import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { PrLive } from "@realm/contracts";

const calls: { method: string; params: any }[] = [];
const handlers = new Map<string, (p: any) => void>();
let refuse: { code: string; message: string } | null = null;
let answer: PrLive | null = null;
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
          return answer ?? live({ ref: params.ref });
        }
        if (method === "codeReview.unwatch") return { ok: true };
        throw new Error(`unexpected ${method}`);
      },
    }),
  };
});

import { createElement, type ReactNode } from "react";
import { createAppStore, StoreContext } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { forgetReadings, usePrLive } from "./pr-live";

let store = createAppStore(fakeApi());
/** The hook under a window's store, which is where its toasts go. */
const renderLive = <T,>(fn: () => T) =>
  renderHook(fn, { wrapper: ({ children }: { children: ReactNode }) => createElement(StoreContext.Provider, { value: store }, children) });
const toasts = () => store.getState().toasts.map((t) => t.text);

const ref = { owner: "acme", repo: "widgets", number: 42 };
function live(over: Partial<PrLive> = {}): PrLive {
  return { ref, title: "Stream the tokenizer", base: "main", state: "open", draft: false, headSha: "aaa", updatedAt: 1, mergeable: "mergeable",
    mergeState: "clean", decision: null, checks: [], mergedAt: null, mergedBy: null, autoMerge: false, checkedAt: 1, error: null, ...over };
}

afterEach(() => { cleanup(); calls.length = 0; refuse = null; answer = null; forgetReadings(); store = createAppStore(fakeApi()); });

describe("usePrLive", () => {
  it("watches under its holder while mounted, and lets go when unmounted", async () => {
    const { result, unmount } = renderLive(() => usePrLive(ref, "changes:env1"));
    await waitFor(() => expect(result.current.live?.title).toBe("Stream the tokenizer"));
    expect(calls).toEqual([{ method: "codeReview.watch", params: { ref, holder: expect.stringMatching(/^changes:env1~\d+$/) } }]);
    const held = calls[0]!.params.holder;
    unmount();
    expect(calls.at(-1)).toEqual({ method: "codeReview.unwatch", params: { ref, holder: held } });
  });

  it("lets go of only its own hold when two surfaces of one window show the request under one holder", async () => {
    // Code review's summary mounted twice for the same request. THE MUTANT: the bare holder, and
    // the first to unmount takes the other's hold with it on the server.
    const one = renderLive(() => usePrLive(ref, "review:acme/widgets#42"));
    const two = renderLive(() => usePrLive(ref, "review:acme/widgets#42"));
    await waitFor(() => expect(two.result.current.live).not.toBeNull());
    const held = calls.filter((c) => c.method === "codeReview.watch").map((c) => c.params.holder);
    expect(new Set(held).size).toBe(2);
    one.unmount();
    expect(calls.filter((c) => c.method === "codeReview.unwatch").map((c) => c.params.holder)).toEqual([held[0]]);
    two.unmount();
  });

  it("keeps a long holder within the server's 128 characters, with its mount's mark whole", async () => {
    const { unmount } = renderLive(() => usePrLive(ref, `review:${"o".repeat(39)}/${"r".repeat(100)}#42`));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.params.holder).toHaveLength(128);
    expect(calls[0]!.params.holder).toMatch(/~\d+$/);
    unmount();
  });

  it("says the merge in a toast once, as the reading turns from open to merged while it is shown", async () => {
    const { result } = renderLive(() => usePrLive(ref, "tab:item1"));
    await waitFor(() => expect(result.current.live).not.toBeNull());
    const merged = live({ state: "merged", mergedBy: "octo", checks: [] });
    act(() => handlers.get("codeReview.prChanged")!({ key: "acme/widgets#42", live: merged }));
    act(() => handlers.get("codeReview.prChanged")!({ key: "acme/widgets#42", live: { ...merged, checkedAt: 2 } }));
    expect(toasts()).toEqual(["#42 merged into main"]);
  });

  it("leads with the merge when the reading jumps from failing checks to merged", async () => {
    const failing = live({ checks: [{ name: "test", state: "failure", phase: "done", url: null, workflow: null, startedAt: 1, completedAt: 2, required: false }] });
    const { result } = renderLive(() => usePrLive(ref, "tab:item1"));
    await waitFor(() => expect(result.current.live).not.toBeNull());
    act(() => handlers.get("codeReview.prChanged")!({ key: "acme/widgets#42", live: failing }));
    act(() => handlers.get("codeReview.prChanged")!({ key: "acme/widgets#42", live: live({ state: "merged" }) }));
    expect(toasts()).toEqual(["#42 merged into main"]);
  });

  it("says nothing for a request first read merged, or one that merges with nothing showing it", async () => {
    answer = live({ state: "merged", mergedBy: "octo" });
    const { result, unmount } = renderLive(() => usePrLive(ref, "tab:item1"));
    await waitFor(() => expect(result.current.live?.state).toBe("merged"));
    unmount();
    forgetReadings();
    answer = null;
    const two = renderLive(() => usePrLive(ref, "tab:item1"));
    await waitFor(() => expect(two.result.current.live?.state).toBe("open"));
    two.unmount();
    // Nothing on screen holds it now; the server's notification carries the news.
    act(() => handlers.get("codeReview.prChanged")?.({ key: "acme/widgets#42", live: live({ state: "merged" }) }));
    expect(toasts()).toEqual([]);
  });

  it("takes each changed reading the server sends for its request, and none for another", async () => {
    const { result } = renderLive(() => usePrLive(ref, "tab:item1"));
    await waitFor(() => expect(result.current.live).not.toBeNull());
    act(() => handlers.get("codeReview.prChanged")!({ key: "acme/widgets#42", live: live({ state: "merged", mergedBy: "octo" }) }));
    expect(result.current.live).toMatchObject({ state: "merged", mergedBy: "octo" });
    act(() => handlers.get("codeReview.prChanged")!({ key: "acme/widgets#43", live: live({ state: "closed" }) }));
    expect(result.current.live?.state).toBe("merged");
  });

  it("says why there is no reading, and asks again on retry", async () => {
    refuse = { code: "GH_SIGNED_OUT", message: "gh is not signed in to GitHub" };
    const { result } = renderLive(() => usePrLive(ref, "tab:item1"));
    await waitFor(() => expect(result.current.error).toEqual({ code: "GH_SIGNED_OUT", message: "gh is not signed in to GitHub" }));
    refuse = null;
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.live).not.toBeNull());
    expect(result.current.error).toBeNull();
    expect(calls.filter((c) => c.method === "codeReview.watch")).toHaveLength(2);
  });

  it("watches nothing without a request", () => {
    const { result } = renderLive(() => usePrLive(null, "changes:env1"));
    expect(result.current).toMatchObject({ live: null, error: null });
    expect(calls).toEqual([]);
  });
});
