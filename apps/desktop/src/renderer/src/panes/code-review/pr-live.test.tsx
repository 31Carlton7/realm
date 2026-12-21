import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { PrLive } from "@realm/contracts";

const calls: { method: string; params: any }[] = [];
const handlers = new Map<string, (p: any) => void>();
let refuse: { code: string; message: string } | null = null;
vi.mock("../../rpc/client", () => {
  class RpcError extends Error { constructor(public code: string, message: string) { super(message); } }
  return {
    RpcError,
    rpc: () => ({
      on: (event: string, fn: (p: any) => void) => { handlers.set(event, fn); return () => handlers.delete(event); },
      call: async (method: string, params: any) => {
        calls.push({ method, params });
        if (method === "codeReview.watch") {
          if (refuse) throw new RpcError(refuse.code, refuse.message);
          return live({ ref: params.ref });
        }
        if (method === "codeReview.unwatch") return { ok: true };
        throw new Error(`unexpected ${method}`);
      },
    }),
  };
});

import { forgetReadings, usePrLive } from "./pr-live";

const ref = { owner: "acme", repo: "widgets", number: 42 };
function live(over: Partial<PrLive> = {}): PrLive {
  return { ref, title: "Stream the tokenizer", base: "main", state: "open", draft: false, headSha: "aaa", updatedAt: 1, mergeable: "mergeable",
    mergeState: "clean", decision: null, checks: [], mergedAt: null, mergedBy: null, autoMerge: false, checkedAt: 1, error: null, ...over };
}

afterEach(() => { cleanup(); calls.length = 0; refuse = null; forgetReadings(); });

describe("usePrLive", () => {
  it("watches under its holder while mounted, and lets go when unmounted", async () => {
    const { result, unmount } = renderHook(() => usePrLive(ref, "changes:env1"));
    await waitFor(() => expect(result.current.live?.title).toBe("Stream the tokenizer"));
    expect(calls).toEqual([{ method: "codeReview.watch", params: { ref, holder: "changes:env1" } }]);
    unmount();
    expect(calls.at(-1)).toEqual({ method: "codeReview.unwatch", params: { ref, holder: "changes:env1" } });
  });

  it("takes each changed reading the server sends for its request, and none for another", async () => {
    const { result } = renderHook(() => usePrLive(ref, "tab:item1"));
    await waitFor(() => expect(result.current.live).not.toBeNull());
    act(() => handlers.get("codeReview.prChanged")!({ key: "acme/widgets#42", live: live({ state: "merged", mergedBy: "octo" }) }));
    expect(result.current.live).toMatchObject({ state: "merged", mergedBy: "octo" });
    act(() => handlers.get("codeReview.prChanged")!({ key: "acme/widgets#43", live: live({ state: "closed" }) }));
    expect(result.current.live?.state).toBe("merged");
  });

  it("says why there is no reading, and asks again on retry", async () => {
    refuse = { code: "GH_SIGNED_OUT", message: "gh is not signed in to GitHub" };
    const { result } = renderHook(() => usePrLive(ref, "tab:item1"));
    await waitFor(() => expect(result.current.error).toEqual({ code: "GH_SIGNED_OUT", message: "gh is not signed in to GitHub" }));
    refuse = null;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.live).not.toBeNull());
    expect(result.current.error).toBeNull();
    expect(calls.filter((c) => c.method === "codeReview.watch")).toHaveLength(2);
  });

  it("watches nothing without a request", () => {
    const { result } = renderHook(() => usePrLive(null, "changes:env1"));
    expect(result.current).toMatchObject({ live: null, error: null });
    expect(calls).toEqual([]);
  });
});
