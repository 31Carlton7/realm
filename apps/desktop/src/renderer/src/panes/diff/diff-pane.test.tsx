import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { StrictMode } from "react";
import { act, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { DiffFile, DiffSummary, Environment, FileDiff, ShipResult, TurnChanges } from "@realm/contracts";
import { StoreContext, createAppStore, patchKey } from "../../state/store";
import { fakeApi, item, session, type FakeData } from "../../state/store.test-fakes";
import { DiffPane } from "./DiffPane";
import { resetThumbnailCache } from "../../components/use-thumbnail";
import { forgetReadings } from "../code-review/pr-live";
import { forgetHeld, pageHeld } from "../code-review/held";

/* gh, as the pull request row reaches it: the branch's request (`workspace.pullRequest`) and its live
   reading (`codeReview.watch`). Everything else stays the real client's. */
const gh = vi.hoisted(() => ({
  url: null as string | null,
  refuse: null as { code: string; message: string } | null,
  reading: {} as Record<string, unknown>,
  calls: [] as string[],
}));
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
          if (gh.refuse) throw new real.RpcError(gh.refuse.code, gh.refuse.message);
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
afterEach(() => { gh.url = null; gh.refuse = null; gh.reading = {}; gh.calls.length = 0; forgetReadings(); forgetHeld(); });

const CWD = "/tmp/worktrees/s1/fix-login";
const env = (extra: Partial<Environment> = {}): Environment =>
  ({ id: "env1", spaceId: "s1", path: CWD, branch: "realm/fix-login", kind: "worktree", portBlockStart: 41020, createdAt: 0, updatedAt: 0, ...extra });

const file = (path: string, extra: Partial<DiffFile> = {}): DiffFile =>
  ({ path, oldPath: null, status: "modified", staged: false, unstaged: true, binary: false, additions: 1, deletions: 0, ...extra });

const summary = (files: DiffFile[], extra: Partial<DiffSummary> = {}): DiffSummary =>
  ({ root: CWD, branch: "realm/fix-login", files, totalFiles: files.length, truncated: false, ...extra });

const patch = (path: string, extra: Partial<FileDiff> = {}): FileDiff => ({
  path, oldPath: null, staged: false, binary: false, truncated: false, truncatedReason: null, additions: 1, deletions: 1,
  hunks: [{ header: "fn main", oldStart: 10, oldLines: 2, newStart: 10, newLines: 2, lines: [
    { kind: "context", text: "keep", oldLine: 10, newLine: 10 },
    { kind: "del", text: "old line", oldLine: 11, newLine: null },
    { kind: "add", text: "new line", oldLine: null, newLine: 11 },
  ] }],
  ...extra,
});

async function mount(data: FakeData = {}, diffs: Record<string, DiffSummary | null> = { [CWD]: summary([file("src/a.ts")]) }) {
  const api = fakeApi({
    environments: { s1: [env()] },
    sessions: [session("se1", "s1", { environmentId: "env1", cwd: CWD })],
    diffs,
    checkpoints: { env1: [] },
    ...data,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  const r = render(
    <StoreContext.Provider value={store}>
      <DiffPane item={item("i9", "s1", { kind: "diff", refId: "env1", title: "Changes" })} visible />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(api.calls.some((c) => c.startsWith(`diff:${CWD}`))).toBe(true));
  return { api, store, ...r };
}

const rowFor = (path: string) => screen.getByText(path.split("/").pop()!).closest(".diff-file") as HTMLElement;

describe("DiffPane", () => {
  it("opens the row of the file it was asked for, the longest path the asked one ends in, and only once", async () => {
    const { store } = await mount({}, { [CWD]: summary([file("a.ts"), file("src/a.ts")]) });
    await screen.findByRole("button", { name: "Expand src/a.ts" });
    act(() => { void store.getState().openDiffAt("env1", `${CWD}/src/a.ts`); });
    expect(await screen.findByRole("button", { name: "Collapse src/a.ts" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand a.ts" })).toBeInTheDocument();
    expect(store.getState().diffAsked).toEqual({});
  });

  it("leads with what changed in plain words, each file saying what happened to it, with its counts", async () => {
    await mount({}, { [CWD]: summary([file("src/a.ts", { additions: 3, deletions: 1 }), file("README.md", { status: "untracked", additions: 0 })]) });
    expect(screen.getByRole("heading", { level: 2, name: "Changed 2 files" })).toBeInTheDocument();
    const row = rowFor("src/a.ts");
    expect(within(row).getByText("+3")).toBeInTheDocument();
    expect(within(row).getByText("−1")).toBeInTheDocument();
    expect(within(row).getByText("Edited")).toBeInTheDocument();
    // The directory is a dimmer tier of the same label, not a second line.
    expect(within(row).getByText("src/")).toBeInTheDocument();
    // A word, not git's letter for it ("?").
    expect(within(rowFor("README.md")).getByText("New")).toBeInTheDocument();
  });

  it("puts the branch, what is left to push and pull, and the line totals on a quiet line under the summary", async () => {
    const files = [file("src/a.ts", { additions: 3, deletions: 1 }), file("src/b.ts", { additions: 2, deletions: 0 })];
    await mount({ gitInfo: { [CWD]: { branch: "realm/fix-login", additions: 5, deletions: 1, dirty: 2, ahead: 2, behind: 1 } } }, { [CWD]: summary(files) });
    const meta = document.querySelector(".diff-summary-meta") as HTMLElement;
    await waitFor(() => expect(within(meta).getByText("2 commits to push")).toBeInTheDocument());
    expect(within(meta).getByText("realm/fix-login")).toBeInTheDocument();
    expect(within(meta).getByText("1 commit to pull")).toBeInTheDocument();
    expect(within(meta).getByText("+5")).toBeInTheDocument();
    expect(within(meta).getByText("−1")).toBeInTheDocument();
    expect(within(meta).queryByText(/conflict/)).toBeNull();
  });

  it("names a conflict, the one fact on that line a person has to act on", async () => {
    await mount({}, { [CWD]: summary([file("src/a.ts", { status: "conflicted" }), file("src/b.ts", { status: "conflicted" })]) });
    expect(within(document.querySelector(".diff-summary-meta") as HTMLElement).getByText("2 conflicts to resolve")).toBeInTheDocument();
    expect(within(rowFor("src/a.ts")).getByText("Conflict to resolve")).toBeInTheDocument();
  });

  it("groups the files by kind once there is more than one kind, and not before", async () => {
    const { unmount } = await mount({}, { [CWD]: summary([file("src/a.ts"), file("notes.md"), file("src/b.ts")]) });
    const groups = [...document.querySelectorAll(".diff-group")];
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Documents", "Code"]);
    expect(within(groups[1] as HTMLElement).getByText("2")).toBeInTheDocument(); // the head's count
    expect([...groups[1]!.querySelectorAll(".diff-base")].map((b) => b.textContent)).toEqual(["a.ts", "b.ts"]);
    unmount();
    // One kind: the summary already says "code files", and a "Code" head would only say it again.
    await mount({}, { [CWD]: summary([file("src/a.ts"), file("src/b.ts")]) });
    expect(screen.getByRole("heading", { level: 2, name: "Changed 2 code files" })).toBeInTheDocument();
    expect(document.querySelector(".diff-group")).toBeNull();
  });

  it("opens a document in Documents, and shows its lines only when asked", async () => {
    const { api } = await mount({ patches: { [`${CWD}|notes/plan.md|false`]: patch("notes/plan.md") } }, { [CWD]: summary([file("notes/plan.md")]) });
    fireEvent.click(screen.getByRole("button", { name: "Open notes/plan.md" }));
    await waitFor(() => expect(api.calls).toContain(`openDocumentPath:s1:${CWD}/notes/plan.md`));
    // Opening it read nothing of its patch; the chevron is what does.
    expect(api.calls.some((c) => c.startsWith("fileDiff:"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Show the lines that changed in notes/plan.md" }));
    await waitFor(() => expect(screen.getByText("new line")).toBeInTheDocument());
  });

  it("opens code by its lines, as it always has — a source file is read as its patch", async () => {
    await mount({}, { [CWD]: summary([file("src/a.ts")]) });
    expect(screen.queryByRole("button", { name: /^Open src\/a\.ts/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Expand src/a.ts" })).toBeInTheDocument();
  });

  it("dissolves the scroller itself, rather than standing a band beside it", async () => {
    const { container } = await mount();
    // The dissolve is a mask ON the list (`useDissolve`), so what there is to check is that the list
    // is the element carrying it and that no band was left behind beside it. The mutant this kills
    // is the old shape returning: a sibling that paints, which over a translucent pane is a smudge.
    await waitFor(() => expect(container.querySelector(".diff-list")).toHaveAttribute("data-dissolve"));
    expect(container.querySelector(".diff-fade")).toBeNull();
  });

  it("fetches a file's patch only when the row is expanded", async () => {
    const { api } = await mount({ patches: { [`${CWD}|src/a.ts|false`]: patch("src/a.ts") } });
    expect(api.calls.some((c) => c.startsWith("fileDiff:"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Expand src\/a\.ts/ }));
    await waitFor(() => expect(screen.getByText("new line")).toBeInTheDocument());
    expect(api.calls.filter((c) => c.startsWith("fileDiff:"))).toEqual([`fileDiff:${CWD}|src/a.ts|false`]);
    // Line numbers come from the hunk header, not from a count starting at 1.
    const added = screen.getByText("new line").closest(".diff-line")!;
    expect(added).toHaveAttribute("data-kind", "add");
    expect(within(added as HTMLElement).getByText("11")).toBeInTheDocument();
  });

  it("draws a changed picture as the last commit's beside the one on disk, and never asks for its patch", async () => {
    const before = "data:image/png;base64,QkVGT1JF";
    const after = "data:image/png;base64,QUZURVI=";
    const preview = vi.fn(async () => after);
    const cut = vi.fn(async () => "data:image/png;base64,Q1VU");
    window.realm = { ...window.realm, attachmentThumbnail: cut, files: { ...window.realm?.files, preview } } as typeof window.realm;
    const { api } = await mount({ headImages: { [`${CWD}|shots/logo.png`]: before } },
      { [CWD]: summary([file("shots/logo.png", { binary: true, additions: 0, deletions: 0 })]) });
    const row = rowFor("shots/logo.png");
    await waitFor(() => expect(row.querySelector(".diff-thumb[data-side='after']")).toHaveAttribute("src", after));
    expect(row.querySelector(".diff-thumb[data-side='before']")).toHaveAttribute("src", before);
    // The after side is the whole picture, like the before side: a cut size would show a tall one's middle only.
    expect(preview).toHaveBeenCalledWith(expect.stringMatching(/shots\/logo\.png$/));
    expect(cut).not.toHaveBeenCalled();
    expect(api.calls).toContain(`headImage:${CWD}|shots/logo.png`);
    // A picture is looked at, not read as lines: no chevron, no patch, no "binary".
    expect(within(row).queryByRole("button", { name: /lines that changed/ })).toBeNull();
    expect(within(row).queryByText("binary")).toBeNull();
    expect(screen.getByRole("button", { name: "Open shots/logo.png" })).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("fileDiff:"))).toBe(false);
  });

  it("draws a picture the agent redrew as it is now, not as an earlier look at the same path left it", async () => {
    resetThumbnailCache();
    let drawn = "data:image/png;base64,T0xE"; // what the file looked like the first time it was shown
    window.realm = { ...window.realm, files: { ...window.realm?.files, preview: vi.fn(async () => drawn) } } as typeof window.realm;
    const { api, store } = await mount({}, { [CWD]: summary([file("hero.png", { binary: true })]) });
    const after = () => rowFor("hero.png").querySelector(".diff-thumb[data-side='after']");
    await waitFor(() => expect(after()).toHaveAttribute("src", "data:image/png;base64,T0xE"));
    drawn = "data:image/png;base64,TkVX";
    // The list is read again — a turn ended — and the same path is a different picture now. A fresh
    // object, as every read over the wire is.
    api.data.diffs[CWD] = summary([file("hero.png", { binary: true })]);
    await act(async () => { await store.getState().refreshDiff(CWD); });
    await waitFor(() => expect(after()).toHaveAttribute("src", "data:image/png;base64,TkVX"));
  });

  it("asks for no before for a new picture, and a renamed one's before under its old name", async () => {
    const { api } = await mount({}, { [CWD]: summary([
      file("new.png", { status: "untracked" }),
      file("art/moved.png", { status: "renamed", oldPath: "moved.png", binary: true }),
    ]) });
    await waitFor(() => expect(api.calls).toContain(`headImage:${CWD}|moved.png`));
    expect(api.calls.filter((c) => c.startsWith("headImage:"))).toEqual([`headImage:${CWD}|moved.png`]);
    expect(within(rowFor("art/moved.png")).getByText("Renamed from moved.png")).toBeInTheDocument();
    // Git has not counted an untracked picture, so it is not "binary" yet — still nothing to read as lines.
    expect(within(rowFor("new.png")).queryByRole("button", { name: /lines that changed/ })).toBeNull();
  });

  it("offers the lines of a picture drawn as text, and of a document that is text", async () => {
    await mount({}, { [CWD]: summary([file("logo.svg"), file("brief.docx", { status: "untracked" }), file("notes.md")]) });
    expect(screen.getByRole("button", { name: "Show the lines that changed in logo.svg" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show the lines that changed in notes.md" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /lines that changed in brief\.docx/ })).toBeNull();
  });

  it("stages exactly the file whose button was pressed", async () => {
    const { api } = await mount({}, { [CWD]: summary([file("src/a.ts"), file("src/b.ts")]) });
    fireEvent.click(within(rowFor("src/b.ts")).getByRole("button", { name: "Stage" }));
    await waitFor(() => expect(api.calls).toContain(`stage:${CWD}|src/b.ts`));
    // The mutant this kills: staging the first file, or all of them.
    expect(api.calls.filter((c) => c.startsWith("stage:"))).toEqual([`stage:${CWD}|src/b.ts`]);
  });

  it("offers both sides for a file that is staged AND edited again, and drops its cached patches on staging", async () => {
    const both = file("src/a.ts", { staged: true, unstaged: true });
    const { api, store } = await mount({}, { [CWD]: summary([both]) });
    store.setState({ patches: {
      [patchKey(CWD, "src/a.ts", true)]: patch("src/a.ts", { staged: true }),
      [patchKey(CWD, "src/a.ts", false)]: patch("src/a.ts"),
    } });
    const row = rowFor("src/a.ts");
    expect(within(row).getByRole("button", { name: "Stage" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Unstage" })).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Stage" }));
    await waitFor(() => expect(api.calls).toContain(`stage:${CWD}|src/a.ts`));
    // Both sides are gone: a patch cached before staging describes a state that no longer exists.
    expect(Object.keys(store.getState().patches)).toEqual([]);
  });

  it("stages everything with one press, naming every unstaged file", async () => {
    const { api } = await mount({}, { [CWD]: summary([file("a.ts"), file("b.ts"), file("c.ts", { staged: true, unstaged: false })]) });
    fireEvent.click(screen.getByRole("button", { name: "Stage all" }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("stage:"))).toBe(true));
    expect(api.calls.filter((c) => c.startsWith("stage:"))).toEqual([`stage:${CWD}|a.ts,b.ts`]);
  });

  it("refuses to ship without a message, and ships with one", async () => {
    const { api } = await mount({}, { [CWD]: summary([file("a.ts", { staged: true, unstaged: false })]) });
    const button = screen.getByRole("button", { name: /Commit, push & PR/ });
    expect(button).toBeDisabled(); // no message yet
    fireEvent.change(screen.getByRole("textbox", { name: "Commit message" }), { target: { value: "  " } });
    expect(button).toBeDisabled(); // whitespace is not a message
    fireEvent.change(screen.getByRole("textbox", { name: "Commit message" }), { target: { value: "Fix the login flow" } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("ship:"))).toBe(true));
    expect(api.calls.find((c) => c.startsWith("ship:")))
      .toBe(`ship:${CWD}|commit=true|msg=Fix the login flow|push=true|upstream=false|pr=true|env=env1`);
  });

  it("cannot ship with nothing staged", async () => {
    await mount({}, { [CWD]: summary([file("a.ts")]) }); // unstaged only
    fireEvent.change(screen.getByRole("textbox", { name: "Commit message" }), { target: { value: "a message" } });
    expect(screen.getByRole("button", { name: /Commit, push & PR/ })).toBeDisabled();
    expect(screen.getByText("Nothing staged")).toBeInTheDocument();
  });

  it("explains a missing upstream and offers to set one, without committing twice", async () => {
    const noUpstream: ShipResult = {
      commit: { state: "committed", sha: "abc1234def", subject: "Fix it", reason: null },
      push: { state: "no-upstream", remote: "origin", branch: "realm/fix-login", reason: "realm/fix-login has never been pushed; origin does not know about it yet" },
      pr: { state: "skipped", url: null, reason: "the branch is not on the remote yet" },
    };
    const { api } = await mount({ shipResult: noUpstream }, { [CWD]: summary([file("a.ts", { staged: true, unstaged: false })]) });
    fireEvent.change(screen.getByRole("textbox", { name: "Commit message" }), { target: { value: "Fix it" } });
    fireEvent.click(screen.getByRole("button", { name: /Commit, push & PR/ }));
    await waitFor(() => expect(screen.getByText(/never been pushed/)).toBeInTheDocument());
    expect(screen.getByText("abc1234")).toBeInTheDocument(); // the commit that DID happen, short sha
    fireEvent.click(screen.getByRole("button", { name: "Push and set upstream" }));
    await waitFor(() => expect(api.calls.filter((c) => c.startsWith("ship:"))).toHaveLength(2));
    // The retry must not commit again — the commit already landed.
    expect(api.calls.filter((c) => c.startsWith("ship:"))[1]).toContain("commit=false");
    expect(api.calls.filter((c) => c.startsWith("ship:"))[1]).toContain("upstream=true");
    // The retry names the same environment: the durable log must file the pushed commit under the
    // pane's checkout, not an unattributed cwd (Plan 14 W1).
    expect(api.calls.filter((c) => c.startsWith("ship:"))[1]).toContain("env=env1");
  });

  it("gives a rejected push no fix button, only the explanation", async () => {
    const rejected: ShipResult = {
      commit: { state: "committed", sha: "aaa", subject: "x", reason: null },
      push: { state: "rejected", remote: "origin", branch: "main", reason: "origin has commits main does not — pull or rebase, then ship again" },
      pr: { state: "skipped", url: null, reason: null },
    };
    await mount({ shipResult: rejected }, { [CWD]: summary([file("a.ts", { staged: true, unstaged: false })]) });
    fireEvent.change(screen.getByRole("textbox", { name: "Commit message" }), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /Commit, push & PR/ }));
    await waitFor(() => expect(screen.getByText(/pull or rebase/)).toBeInTheDocument());
    // There is no force-push in Realm, so there must be no button offering one.
    expect(screen.queryByRole("button", { name: /force/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Push and set upstream/ })).toBeNull();
  });

  it("hands back a compare link when gh could not open the request", async () => {
    const compare: ShipResult = {
      commit: { state: "nothing-to-commit", sha: null, subject: null, reason: null },
      push: { state: "up-to-date", remote: "origin", branch: "main", reason: null },
      pr: { state: "compare", url: "https://github.com/acme/widgets/compare/main...feat?expand=1", reason: "gh is not installed — open this link to create the request" },
    };
    const { store } = await mount({ shipResult: compare }, { [CWD]: summary([file("a.ts", { staged: true, unstaged: false })]) });
    store.setState({ shipResults: { [CWD]: compare } });
    const link = await screen.findByRole("link", { name: "Open a pull request" });
    expect(link).toHaveAttribute("href", compare.pr.url);
  });

  it("says how many files it is NOT showing when the list was truncated", async () => {
    await mount({}, { [CWD]: summary([file("a.ts")], { totalFiles: 4213, truncated: true }) });
    expect(screen.getByText(/Showing 1 of 4213 changed files/)).toBeInTheDocument();
  });

  it("draws the FOLDER when a checkout has no repository, rather than a sentence with a path in it", async () => {
    /* It was one grey line with the whole absolute path inlined — which for a real path is a line
       nobody reads to the end of. The pane's subject is a directory, so the empty state draws one:
       which folder, where, and the one thing you can still do with it. */
    await mount({}, { [CWD]: null });
    expect(await screen.findByText(/no git repository here/)).toBeInTheDocument();
    // The folder's own name, on its own, and the full path as machine text beneath it.
    expect(screen.getByRole("heading", { name: CWD.split("/").pop()! })).toBeInTheDocument();
    expect(screen.getByText(CWD)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reveal in Finder" })).toBeInTheDocument();
  });

  /**
   * The named mutant: a pane that captured its checkout path once would keep rendering the tree it
   * mounted on. The pane reads the ENVIRONMENT every render, so moving the row moves the pane.
   */
  it("follows its environment when the row's path changes, and refetches", async () => {
    const MOVED = "/tmp/worktrees/s1/moved";
    const { api, store } = await mount({ diffs: { [CWD]: summary([file("old.ts")]), [MOVED]: summary([file("new.ts")]) } },
      { [CWD]: summary([file("old.ts")]), [MOVED]: summary([file("new.ts")]) });
    expect(screen.getByText("old.ts")).toBeInTheDocument();
    store.setState({ environments: { env1: env({ path: MOVED }) } });
    await waitFor(() => expect(screen.getByText("new.ts")).toBeInTheDocument());
    expect(screen.queryByText("old.ts")).toBeNull();
    expect(api.calls).toContain(`diff:${MOVED}`);
  });

  it("says so when the environment is gone rather than showing another checkout's tree", async () => {
    const { store } = await mount();
    store.setState({ environments: {} });
    await waitFor(() => expect(screen.getByText("This checkout no longer exists.")).toBeInTheDocument());
  });
});

describe("checkpoint history", () => {
  it("opens the checkout's checkpoints from the header, scoped to the environment", async () => {
    const { api, store } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    await waitFor(() => expect(api.calls).toContain("listCheckpoints:env1|*"));
    expect(store.getState().sheet).toEqual({ kind: "checkpoints", environmentId: "env1", sessionId: null });
  });
});

/** Plan 13 W3: the review section — the persisted verdict, and the pane's Request review entry. */
describe("the review section", () => {
  const verdict = (extra: Partial<import("@realm/contracts").ReviewResult> = {}): import("@realm/contracts").ReviewResult => ({
    environmentId: "env1", sessionId: "01ARZ3NDEKTSV4RRFFQ69G5RV1", sessionTitle: "Review: fix-login",
    outcome: "done", text: "Verdict: refuted — inverted guard at src/a.ts:3", createdAt: 0, ...extra });

  it("fetches the persisted verdict on mount (reload keeps it) and renders it as agent output; ✕ dismisses server-side", async () => {
    const { api } = await mount({ reviews: { env1: verdict() } });
    expect(await screen.findByText(/Verdict: refuted/)).toBeInTheDocument();
    expect(api.calls).toContain("getReview:env1");
    expect(document.querySelector(".diff-review-body")).toHaveAttribute("data-agent-output");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss review" }));
    await waitFor(() => expect(api.calls).toContain("dismissReview:env1"));
    await waitFor(() => expect(screen.queryByText(/Verdict: refuted/)).toBeNull());
  });

  it("Request review asks the server, holds the button while in flight, and re-arms when the verdict lands", async () => {
    const { api, store } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "Request review" }));
    await waitFor(() => expect(api.calls).toContain("requestReview:env1"));
    expect(screen.getByRole("button", { name: "Reviewing…" })).toBeDisabled();
    // The verdict arrives as review.changed — exactly what the App subscription applies.
    act(() => store.getState().applyReviewChanged({ environmentId: "env1", review: verdict() }));
    expect(await screen.findByText(/Verdict: refuted/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request review" })).toBeInTheDocument();
  });

  it("a ship-cleared verdict disappears (review.changed with null) — the staleness mutant", async () => {
    const { store } = await mount({ reviews: { env1: verdict() } });
    expect(await screen.findByText(/Verdict: refuted/)).toBeInTheDocument();
    act(() => store.getState().applyReviewChanged({ environmentId: "env1", review: null }));
    await waitFor(() => expect(screen.queryByText(/Verdict: refuted/)).toBeNull());
  });

  it("a non-done outcome says the verdict is partial rather than dressing it as finished", async () => {
    await mount({ reviews: { env1: verdict({ outcome: "timeout", text: "got as far as src/" }) } });
    expect(await screen.findByText(/ran out of time — this is partial/)).toBeInTheDocument();
  });

  it("a reviewer someone stopped is partial too — the verdict is what it had written by then", async () => {
    // THE MUTANT: give `stopped` no note. The engine now tells a stop from a finish, and a verdict cut
    // off by a person would sit on the pane reading as the reviewer's last word.
    await mount({ reviews: { env1: verdict({ outcome: "stopped", text: "got as far as src/" }) } });
    expect(await screen.findByText(/stopped before finishing — this is partial/)).toBeInTheDocument();
    expect(document.querySelector(".diff-review")).toHaveAttribute("data-partial");
  });

  it("offers no path from the verdict to the commit controls — the review section holds text, dismiss and the session link only", async () => {
    await mount({ reviews: { env1: verdict() } });
    await screen.findByText(/Verdict: refuted/);
    const section = document.querySelector(".diff-review")!;
    // The BAN, at the UI layer: no button in the review section commits, ships or stages anything.
    const labels = Array.from(section.querySelectorAll("button")).map((b) => b.textContent + (b.getAttribute("aria-label") ?? ""));
    for (const label of labels) expect(label).not.toMatch(/commit|ship|push|stage|merge/i);
  });
});

describe("one turn's changes, for an edit card's Review", () => {
  const turn: TurnChanges = {
    checkpointId: "cp1", settledAt: 200, root: CWD, afterTree: "a".repeat(40), totalFiles: 2,
    files: [
      { path: "web/lib/orgs.ts", oldPath: null, status: "modified", additions: 1, deletions: 1 },
      { path: "assets/logo.png", oldPath: null, status: "added", additions: null, deletions: null },
    ],
  };

  it("shows the turn's own files and patches, read-only, and goes back to the checkout on asking", async () => {
    const { api, store } = await mount({ turnPatches: { "cp1|web/lib/orgs.ts": patch("web/lib/orgs.ts") } });
    await act(async () => { await store.getState().reviewTurn("env1", { changes: turn, asked: "Fix the org access crash path\nand more" }); });
    expect(screen.getByRole("heading", { level: 2, name: "Changed 2 files in one turn" })).toBeInTheDocument();
    expect(screen.getByText("Fix the org access crash path")).toBeInTheDocument();
    // Opened unasked — a turn's handful of files is what a review is for — across the turn's own trees.
    await waitFor(() => expect(screen.getByText("new line")).toBeInTheDocument());
    expect(api.calls).toContain(`turnDiff:cp1|${"a".repeat(40)}|web/lib/orgs.ts`);
    expect(within(rowFor("assets/logo.png")).getByText("New")).toBeInTheDocument();
    // Nothing in a finished turn is staged, so nothing offers to stage it.
    expect(screen.queryByRole("button", { name: /^Stage/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show all changes" }));
    expect(store.getState().diffTurns.env1).toBeUndefined();
    expect(await screen.findByText("src/")).toBeInTheDocument();
  });

  it("lasts as long as its pane: through StrictMode's rehearsal and a tab put away, until the pane closes", async () => {
    // THE MUTANT: end the review when the pane UNMOUNTS. StrictMode unmounts every pane once on mount in
    // dev, and a tab switched away unmounts as well, so the review would be gone the moment it opened.
    const api = fakeApi({
      environments: { s1: [env()] }, sessions: [session("se1", "s1", { environmentId: "env1", cwd: CWD })],
      diffs: { [CWD]: summary([file("src/a.ts")]) }, checkpoints: { env1: [] },
    });
    api.data.items.s1 = [item("i-a", "s1", { kind: "session", refId: "se1" })];
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("i-a");
    await act(async () => { await store.getState().reviewTurn("env1", { changes: turn, asked: null }); });
    const pane = store.getState().items.find((i) => i.kind === "diff" && i.refId === "env1")!;
    const show = () => render(
      <StrictMode><StoreContext.Provider value={store}><DiffPane item={pane} visible /></StoreContext.Provider></StrictMode>,
    );
    show().unmount();
    show();
    expect(await screen.findByText("Changed 2 files in one turn")).toBeInTheDocument();
    // Closed (the panel bar's x, cmd-W, archive, delete all come here): the next way in is the checkout.
    await act(async () => { await store.getState().closeFromLayout(pane.id); });
    expect(store.getState().diffTurns.env1).toBeUndefined();
  });

  it("says where a file's patch went when the turn's snapshot is gone, instead of loading forever", async () => {
    const { store } = await mount();
    await act(async () => { await store.getState().reviewTurn("env1", { changes: { ...turn, files: [turn.files[0]!], totalFiles: 1 }, asked: null }); });
    expect(await screen.findByText(/no turn patch for cp1\|web\/lib\/orgs\.ts/)).toBeInTheDocument();
  });
});

describe("the pull request row", () => {
  const PR = "https://github.com/acme/demo/pull/1072";
  const check = (state: string, phase: string) => ({ name: `c-${Math.random()}`, state, phase, url: null, startedAt: null, completedAt: null, required: false });
  const row = () => document.querySelector(".pr-row") as HTMLElement | null;

  it("names the branch's request by its number and title under the Meta line, never by its URL", async () => {
    gh.url = PR;
    await mount();
    const r = await waitFor(() => { const el = row(); expect(el).not.toBeNull(); return el!; });
    expect(r.closest(".diff-summary")).not.toBeNull();
    expect(within(r).getByText("#1072")).toBeInTheDocument();
    expect(within(r).getByText("Make light mode light")).toBeInTheDocument();
    expect(r.textContent).not.toMatch(/https?:|github\.com/);
    expect(gh.calls).toContain("codeReview.watch");
  });

  it("is absent when the branch has no request", async () => {
    await mount();
    await waitFor(() => expect(gh.calls).toContain("workspace.pullRequest"));
    await act(async () => {});
    expect(row()).toBeNull();
    expect(gh.calls).not.toContain("codeReview.watch");
  });

  it("is absent, and says nothing, when gh is missing or signed out, even over a reading held from before", async () => {
    for (const code of ["GH_MISSING", "GH_SIGNED_OUT"]) {
      gh.url = PR;
      const first = await mount();
      await waitFor(() => expect(row()).not.toBeNull());
      first.unmount();
      // gh goes away; the last reading is still held for the request.
      gh.refuse = { code, message: "gh is not here" };
      gh.calls.length = 0;
      const { unmount } = await mount();
      await waitFor(() => expect(gh.calls).toContain("codeReview.watch"));
      await act(async () => {});
      expect(row()).toBeNull();
      expect(screen.queryByText(/gh is not here/)).toBeNull();
      unmount();
      forgetReadings();
      gh.refuse = null;
    }
  });

  it("takes the place of the ship's Opened line once the ship created the request, its mark landing", async () => {
    const created: ShipResult = {
      commit: { state: "committed", sha: "abc1234", subject: "Make light mode light", reason: null },
      push: { state: "pushed", remote: "origin", branch: "realm/fix-login", reason: null },
      pr: { state: "created", url: PR, reason: null },
    };
    const { store } = await mount({ shipResult: created }, { [CWD]: summary([file("a.ts", { staged: true, unstaged: false })]) });
    act(() => store.setState({ shipResults: { [CWD]: created } }));
    const r = await waitFor(() => { const el = row(); expect(el).not.toBeNull(); return el!; });
    // The mark turns in on the one swap rule.
    const mark = r.querySelector(".pr-row-mark")!;
    expect(mark).toHaveClass("icon-swap");
    await waitFor(() => expect(mark).toHaveAttribute("data-on"));
    expect(screen.getByText(/Committed/)).toBeInTheDocument();
    expect(screen.queryByText(/Opened/)).toBeNull();
    expect(screen.queryByRole("link", { name: PR })).toBeNull();
  });

  it("opens the request's own tab beside the pane on a click, and Code review from its menu", async () => {
    // THE MUTANT: the click back on Code review, which takes the whole window.
    gh.url = PR;
    const { store } = await mount();
    await waitFor(() => expect(row()).not.toBeNull());
    const openPullRequest = vi.fn(async () => {});
    act(() => store.setState({ openPullRequest }));
    fireEvent.click(screen.getByRole("button", { name: /^#1072 Make light mode light/ }));
    await waitFor(() => expect(openPullRequest).toHaveBeenCalledWith({ owner: "acme", repo: "demo", number: 1072 }, true));
    expect(store.getState().pageOverlay).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "More for #1072" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open in Code review" }));
    expect(store.getState().pageOverlay?.kind).toBe("code-review-page");
    expect(pageHeld.selection).toEqual({ owner: "acme", repo: "demo", number: 1072 });
  });

  it("opens the tab beside the session that owns the pane", async () => {
    gh.url = PR;
    const api = fakeApi({
      environments: { s1: [env()] },
      sessions: [session("se1", "s1", { environmentId: "env1", cwd: CWD })],
      items: { s1: [item("i-se1", "s1", { kind: "session", refId: "se1", title: "Fix login" }), item("i9", "s1", { kind: "diff", refId: "env1", title: "Changes" })] },
      diffs: { [CWD]: summary([file("src/a.ts")]) }, checkpoints: { env1: [] },
    });
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().openItem("i-se1");
    await store.getState().openInSidePane("se1", "i9");
    const openPullRequest = vi.fn(async () => {});
    store.setState({ openPullRequest });
    render(<StoreContext.Provider value={store}><DiffPane item={store.getState().items.find((i) => i.id === "i9")!} visible /></StoreContext.Provider>);
    await waitFor(() => expect(row()).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /^#1072 Make light mode light/ }));
    await waitFor(() => expect(openPullRequest).toHaveBeenCalledWith({ owner: "acme", repo: "demo", number: 1072 }, { sessionId: "se1" }));
  });

  it("offers Open on GitHub in a Realm tab, Copy link and Open in Code review in its menu", async () => {
    gh.url = PR;
    const { store } = await mount();
    await waitFor(() => expect(row()).not.toBeNull());
    const openLinkInBrowser = vi.fn(async () => {});
    act(() => store.setState({ openLinkInBrowser }));
    fireEvent.click(screen.getByRole("button", { name: "More for #1072" }));
    const items = (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
    expect(items).toEqual(["Open on GitHub", "Copy link", "Open in Code review"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open on GitHub" }));
    await waitFor(() => expect(openLinkInBrowser).toHaveBeenCalledWith(PR));
  });

  it("says each state's checks in one phrase, with the state's glyph", async () => {
    const t0 = Date.now();
    const cases: [Record<string, unknown>, string, string | null][] = [
      [{ checks: [check("success", "done"), check("success", "done"), check("success", "done"), check("pending", "running"), check("pending", "queued")] },
        "3 of 5 checks passed · 1 running · 1 queued", "wait"],
      [{ checks: [check("pending", "queued"), check("pending", "queued")] }, "0 of 2 checks passed · 2 queued", "wait"],
      [{ checks: [check("success", "done"), check("success", "done")] }, "All 2 checks passed", "ok"],
      [{ checks: [check("failure", "done"), check("success", "done"), check("success", "done")] }, "1 of 3 checks failed", "bad"],
      [{ checks: [check("failure", "done"), check("pending", "running"), check("pending", "queued")] }, "1 failed · 1 running · 1 queued", "bad"],
      [{ checks: [] }, "No checks", "quiet"],
      [{ state: "merged", mergedBy: "octo", mergedAt: t0 - 120_000 }, "Merged by @octo · 2m ago", "ok"],
      [{ state: "closed" }, "Closed without merging", "quiet"],
    ];
    for (const [reading, words, tone] of cases) {
      gh.url = PR;
      gh.reading = reading;
      const { unmount } = await mount();
      const r = await waitFor(() => { const el = row(); expect(el).not.toBeNull(); return el!; });
      expect(screen.getByRole("button", { name: `#1072 Make light mode light, ${words}` })).toBeInTheDocument();
      const [head] = words.split(" · ");
      expect(r.querySelector(".pr-row-checks")!.textContent).toBe(head);
      expect(r.querySelector(".pr-row-checks")).toHaveAttribute("data-tone", tone);
      if (reading.state === "merged") expect(r.querySelector(".pr-row-mark")).toHaveAttribute("data-state", "merged");
      // The loader only while a check runs; queued alone is the quiet mark.
      if (tone === "wait") expect(r.querySelector(".pr-row-checks .spinner") !== null).toBe(words.includes("running"));
      unmount();
      forgetReadings();
    }
  });

  it("marks merged in the done green and every other state in the quiet ink, never a colour of GitHub's", () => {
    const css = readFileSync(join(__dirname, "../../styles/diff.css"), "utf8");
    const rules = [...css.matchAll(/\.pr-row-mark[^{]*\{([^}]*)\}/g)].map((m) => m[0]);
    const colours = rules.flatMap((r) => [...r.matchAll(/color:\s*([^;}]+)/g)].map((m) => m[1]!.trim()));
    expect(rules.find((r) => r.includes('[data-state="merged"]'))).toMatch(/color:\s*var\(--green\)/);
    for (const c of colours) expect(c).toMatch(/^var\(--(green|ink-2)\)$/);
  });
});
