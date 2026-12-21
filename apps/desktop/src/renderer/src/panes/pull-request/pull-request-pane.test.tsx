import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { PrCheck, PrLive } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item } from "../../state/store.test-fakes";
import { forgetReadings } from "../code-review/pr-live";
import { forgetHeld } from "../code-review/held";
import { PullRequestPane } from "./PullRequestPane";

/* gh, as the tab reaches it: the live reading (`codeReview.watch`), the reviews and conversation
   (`codeReview.detail`), and the watcher's changed readings (`codeReview.prChanged`). */
const gh = vi.hoisted(() => ({
  refuse: null as { code: string; message: string } | null,
  reading: {} as Record<string, unknown>,
  calls: [] as string[],
  handlers: new Map<string, (p: any) => void>(),
}));
vi.mock("../../rpc/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../rpc/client")>();
  return {
    ...real,
    rpc: () => ({
      on: (event: string, fn: (p: any) => void) => { gh.handlers.set(event, fn); return () => gh.handlers.delete(event); },
      call: async (method: string, params: any) => {
        gh.calls.push(method);
        if (method === "codeReview.watch") {
          if (gh.refuse) throw new real.RpcError(gh.refuse.code, gh.refuse.message);
          return live(gh.reading);
        }
        if (method === "codeReview.unwatch") return { ok: true };
        if (method === "codeReview.detail") {
          return { ...live(), number: 1072, author: "ada", createdAt: 1, url: "https://github.com/acme/demo/pull/1072", isDraft: false, body: "",
            head: "realm/light-mode", headOwner: null, additions: 412, deletions: 98, changedFiles: 12,
            reviewers: [{ name: "octo", team: false, state: "approved" }], comments: { total: 1, recent: [{ author: "octo", body: "Looks right", createdAt: 1, url: null }] } };
        }
        throw new Error(`unexpected ${method}`);
      },
    }),
  };
});

const ref = { owner: "acme", repo: "demo", number: 1072 };
const check = (name: string, over: Partial<PrCheck> = {}): PrCheck =>
  ({ name, state: "success", phase: "done", url: `https://github.com/acme/demo/runs/${name}`, workflow: "CI", startedAt: 1_000, completedAt: 61_000, required: false, ...over });
function live(over: Record<string, unknown> = {}): PrLive {
  return { ref, title: "Make light mode light", base: "main", state: "open", draft: false, headSha: "aaa", updatedAt: 1, mergeable: "mergeable",
    mergeState: "clean", decision: null, checks: [], mergedAt: null, mergedBy: null, autoMerge: false, checkedAt: Date.now(), error: null, ...over } as PrLive;
}

afterEach(() => { gh.refuse = null; gh.reading = {}; gh.calls.length = 0; forgetReadings(); forgetHeld(); });

async function mount(title = "acme/demo#1072") {
  const store = createAppStore(fakeApi());
  await store.getState().boot();
  const r = render(
    <StoreContext.Provider value={store}>
      <PullRequestPane item={item("ipr", "s1", { kind: "pull-request", refId: "01JPR0000000000000000000PR", title })} visible />
    </StoreContext.Provider>,
  );
  return { store, ...r };
}
const changed = (over: Record<string, unknown>) =>
  act(() => gh.handlers.get("codeReview.prChanged")!({ key: "acme/demo#1072", live: live(over) }));
const toasts = (store: Awaited<ReturnType<typeof mount>>["store"]) => store.getState().toasts.map((t) => t.text);

describe("the Pull request tab", () => {
  it("heads the request with its state, title and branches, and reads its facts top to bottom", async () => {
    gh.reading = { checks: [check("lint"), check("test", { state: "failure" }), check("build", { state: "pending", phase: "running", completedAt: null })] };
    await mount();
    expect(await screen.findByRole("heading", { level: 2, name: "Make light mode light" })).toBeInTheDocument();
    expect(document.querySelector(".prt-head .cr-pill")).toHaveAttribute("data-state", "open");
    await waitFor(() => expect(screen.getByText("realm/light-mode")).toBeInTheDocument());
    const labels = [...document.querySelectorAll(".prt-body .cr-fact-label")].map((l) => l.textContent);
    expect(labels).toEqual(["Checks", "Merge status", "Reviews", "Conversation · 1", "Files"]);
    expect(screen.getByText("1 failed · 1 running")).toBeInTheDocument();
    expect(screen.getByText("12 files · +412 −98")).toBeInTheDocument();
    expect(screen.getByText("Looks right")).toBeInTheDocument();
    // Read-only: no prompter, no Submit review, no merge.
    expect(screen.queryByRole("button", { name: /Submit review|Merge/ })).toBeNull();
    expect(screen.getByText("Checked just now")).toBeInTheDocument();
  });

  it("shows every check at once, failed, then running, then passed, with no toggle to open", async () => {
    // THE MUTANT: the list behind the page's Checks toggle, and the tab opens on a closed fold.
    gh.reading = { checks: [check("lint"), check("build", { state: "pending", phase: "running", completedAt: null }), check("test", { state: "failure" })] };
    await mount();
    await waitFor(() => expect(document.querySelectorAll(".prt-body .cr-check")).toHaveLength(3));
    expect([...document.querySelectorAll(".cr-check-name")].map((n) => n.firstChild?.textContent)).toEqual(["test", "build", "lint"]);
    expect(document.querySelector(".prt-body .cr-fact-toggle")).toBeNull();
  });

  it("says Merges when checks pass while auto-merge is on", async () => {
    gh.reading = { autoMerge: true };
    await mount();
    expect(await screen.findByText("Merges when checks pass")).toBeInTheDocument();
  });

  it("turns over to merged in place: the pill, the summary and one toast", async () => {
    gh.reading = { checks: [check("test", { state: "failure" })] };
    const { store } = await mount();
    await screen.findByText("1 of 1 checks failed");
    changed({ state: "merged", mergedBy: "octo", mergedAt: Date.now(), checks: [check("test", { state: "failure" })] });
    expect(document.querySelector(".prt-head .cr-pill")).toHaveAttribute("data-state", "merged");
    expect(screen.getByText("Merged into main by @octo")).toBeInTheDocument();
    changed({ state: "merged", mergedBy: "octo", mergedAt: Date.now(), checkedAt: Date.now() + 1 });
    expect(toasts(store)).toEqual(["#1072 merged into main"]);
  });

  it("says nothing in a toast for a request that was already merged when the tab opened", async () => {
    // THE MUTANT: a toast for any merged reading, and every tab reopened on an old request announces it.
    gh.reading = { state: "merged", mergedBy: "octo", mergedAt: 1 };
    const { store } = await mount();
    await screen.findByText("Merged into main by @octo");
    expect(toasts(store)).toEqual([]);
  });

  it("draws the merged glyph on the Merge status row, the one the Checks row wears", async () => {
    // THE MUTANT: drop the icon from mergeFact's merged state, and the row falls back to the info circle.
    gh.reading = { state: "merged", mergedBy: "octo", mergedAt: 1 };
    await mount();
    await screen.findByText("Merged into main by @octo");
    const mark = (label: string) => screen.getByRole("heading", { name: label }).parentElement!.querySelector("p svg")!.innerHTML;
    expect(mark("Merge status")).toBe(mark("Checks"));
  });

  it("turns the Merge status row green on a merged request, as the Checks row is", async () => {
    // THE MUTANT: put mergeFact's merged tone back to "quiet", and the row draws its glyph in grey.
    gh.reading = { state: "merged", mergedBy: "octo", mergedAt: 1 };
    await mount();
    await screen.findByText("Merged into main by @octo");
    const tone = (label: string) => screen.getByRole("heading", { name: label }).parentElement!.querySelector("p")!.getAttribute("data-tone");
    expect(tone("Checks")).toBe("ok");
    expect(tone("Merge status")).toBe("ok");
  });

  it("keeps the last reading when a read fails, and says so at its foot with a Retry", async () => {
    await mount();
    await screen.findByText("Checked just now");
    changed({ error: "GitHub took too long to answer" });
    const foot = document.querySelector(".prt-foot") as HTMLElement;
    expect(foot).toHaveAttribute("role", "status");
    expect(within(foot).getByText(/GitHub didn't answer/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Make light mode light" })).toBeInTheDocument();
    gh.calls.length = 0;
    fireEvent.click(within(foot).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(gh.calls).toContain("codeReview.watch"));
  });

  it.each([
    ["GH_MISSING", "gh isn't installed", "Realm reads pull requests through the GitHub CLI.", "Set up in Code review"],
    ["GH_SIGNED_OUT", "gh isn't signed in", "gh auth login", "Check again"],
    ["PR_NOT_FOUND", "Pull request not found", "GitHub has no pull request there, or this account can't see it.", null],
    ["GH_FAILED", "GitHub didn't answer", "connect: network is unreachable", "Try again"],
  ])("before a first reading, says %s in the empty state's shape", async (code, title, line, action) => {
    gh.refuse = { code, message: "connect: network is unreachable" };
    await mount();
    expect(await screen.findByRole("heading", { level: 2, name: title })).toBeInTheDocument();
    const empty = document.querySelector(".empty-state") as HTMLElement;
    expect(within(empty).getByText(line)).toBeInTheDocument();
    const buttons = within(empty).queryAllByRole("button").map((b) => b.textContent).filter((t) => t !== "" && !/copy/i.test(t ?? ""));
    expect(buttons).toEqual(action ? [action] : []);
  });

  it("names a tab whose title is not a request as not found, and asks gh nothing", async () => {
    await mount("Pull request");
    expect(screen.getByRole("heading", { level: 2, name: "Pull request not found" })).toBeInTheDocument();
    expect(gh.calls.filter((c) => c !== "codeReview.unwatch")).toEqual([]);
  });

  it("offers Copy link, Open in Code review and Stop watching in its menu, and opens GitHub in a Realm tab", async () => {
    const { store } = await mount();
    await screen.findByText("Checked just now");
    const openLinkInBrowser = vi.fn(async () => {});
    act(() => store.setState({ openLinkInBrowser }));
    fireEvent.click(screen.getByRole("button", { name: "Open on GitHub" }));
    await waitFor(() => expect(openLinkInBrowser).toHaveBeenCalledWith("https://github.com/acme/demo/pull/1072"));
    fireEvent.click(screen.getByRole("button", { name: "More for #1072" }));
    expect((await screen.findAllByRole("menuitem")).map((i) => i.textContent)).toEqual(["Copy link", "Open in Code review", "Stop watching"]);
  });
});
