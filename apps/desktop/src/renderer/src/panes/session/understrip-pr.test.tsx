import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { forgetReadings } from "../code-review/pr-live";
import { SessionPane } from "./SessionPane";
import { TerminalPrompter } from "./TerminalPrompter";

/* gh, as the line reaches it: the checkout's request and its live reading. */
const gh = vi.hoisted(() => ({ url: null as string | null, reading: {} as Record<string, unknown>, calls: [] as string[] }));
vi.mock("../../rpc/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../rpc/client")>();
  return {
    ...real,
    rpc: () => ({
      on: () => () => {},
      call: async (method: string, params: any) => {
        gh.calls.push(method);
        if (method === "workspace.pullRequest") return { url: gh.url };
        if (method === "codeReview.watch") {
          return { ref: params.ref, title: "Make light mode light", base: "main", state: "open", draft: false, headSha: "aaa", updatedAt: 1,
            mergeable: "mergeable", mergeState: "clean", decision: null, checks: [], mergedAt: null, mergedBy: null, autoMerge: false,
            checkedAt: 1, error: null, ...gh.reading };
        }
        if (method === "codeReview.unwatch") return { ok: true };
        throw new Error(`unexpected ${method}`);
      },
    }),
  };
});
afterEach(() => { cleanup(); gh.url = null; gh.reading = {}; gh.calls.length = 0; forgetReadings(); });

const PR = "https://github.com/acme/demo/pull/1072";
const CWD = "/w/repo";
const check = (state: string, phase: string) => ({ name: `c-${Math.random()}`, state, phase, url: null, startedAt: null, completedAt: null, required: false });
const pane = () => item("i1", "s1", { kind: "session", refId: "se1", title: "T" });

/** Classic's strip, where the request is named; One row, under (the default) leaves it out of its row. */
async function mount(view?: "terminal", git = true) {
  const api = fakeApi({
    settings: { "ui.prompterLayout": "classic" },
    sessions: [session("se1", "s1", { status: "idle", cwd: CWD })],
    items: { s1: [pane()] },
    gitInfo: git ? { [CWD]: { branch: "realm/fix", additions: 0, deletions: 0, dirty: 0 } as any } : {},
  });
  const store = createAppStore(api);
  await store.getState().boot();
  if (view) store.setState({ sessionViewOverrides: { se1: view } });
  render(<StoreContext.Provider value={store}><SessionPane item={pane()} visible /></StoreContext.Provider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 1)); });
  return store;
}
const words = () => document.querySelector(".composer-understrip .understrip-pr")?.textContent ?? null;

describe("the session's pull request, at the end of the under-strip", () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["running", { checks: [check("success", "done"), check("pending", "running")] }, "· PR #1072 · checks running"],
    ["queued", { checks: [check("pending", "queued")] }, "· PR #1072 · checks queued"],
    ["passed", { checks: [check("success", "done")] }, "· PR #1072 · checks passed"],
    ["failing", { checks: [check("failure", "done"), check("pending", "running")] }, "· PR #1072 · checks failing"],
    ["draft", { draft: true, checks: [check("success", "done")] }, "· PR #1072 · draft"],
    ["merged", { state: "merged", mergedBy: "octo", mergedAt: Date.now() }, "· PR #1072 · merged"],
    ["closed", { state: "closed" }, "· PR #1072 · closed"],
  ];
  for (const [name, reading, text] of cases) {
    it(`says ${name}`, async () => {
      gh.url = PR; gh.reading = reading;
      await mount();
      await waitFor(() => expect(words()).toBe(text));
    });
  }

  it("draws nothing for a checkout with no request", async () => {
    await mount();
    await waitFor(() => expect(gh.calls).toContain("workspace.pullRequest"));
    await act(async () => {});
    expect(words()).toBeNull();
  });

  it("asks gh nothing about a folder that is not a checkout", async () => {
    gh.url = PR;
    await mount(undefined, false);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(words()).toBeNull();
    expect(gh.calls).not.toContain("workspace.pullRequest");
  });

  it("opens the request's tab beside the session on a click", async () => {
    gh.url = PR;
    const store = await mount();
    const openPullRequest = vi.fn(async () => {});
    act(() => store.setState({ openPullRequest }));
    await waitFor(() => expect(words()).not.toBeNull());
    fireEvent.click(document.querySelector(".understrip-pr")!);
    await waitFor(() => expect(openPullRequest).toHaveBeenCalledWith({ owner: "acme", repo: "demo", number: 1072 }, { sessionId: "se1" }));
  });

  it("lets go of the watch when the line unmounts", async () => {
    gh.url = PR;
    await mount();
    await waitFor(() => expect(gh.calls).toContain("codeReview.watch"));
    cleanup();
    await waitFor(() => expect(gh.calls).toContain("codeReview.unwatch"));
  });

  it("leaves the Tab order while the number has wrapped out of sight, and comes back when it is drawn", async () => {
    // jsdom lays nothing out: the observer is driven by hand, the number's line set through offsetTop.
    const observers: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(cb: (entries: never[]) => void) { observers.push(() => cb([])); } observe() {} unobserve() {} disconnect() {} });
    let top = 24;
    const spy = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("understrip-pr-number") ? top : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 24);
    try {
      gh.url = PR;
      await mount();
      await waitFor(() => expect(words()).not.toBeNull());
      const button = () => document.querySelector<HTMLButtonElement>(".understrip-pr")!;
      act(() => { for (const fire of observers) fire(); });
      expect(button().tabIndex).toBe(-1);
      expect(button().getAttribute("aria-hidden")).toBe("true");
      top = 0;
      act(() => { for (const fire of observers) fire(); });
      expect(button().tabIndex).toBe(0);
      expect(button().hasAttribute("aria-hidden")).toBe(false);
    } finally {
      spy.mockRestore();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it("shows none on the terminal face", async () => {
    gh.url = PR;
    await mount("terminal");
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(document.querySelector(".understrip-pr")).toBeNull();
    expect(gh.calls).not.toContain("codeReview.watch");
  });
});
