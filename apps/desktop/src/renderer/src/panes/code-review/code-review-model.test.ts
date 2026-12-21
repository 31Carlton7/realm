import { describe, expect, it } from "vitest";
import type { Finding, PrCheck, PrDetail, PrFile, PrSummary } from "@realm/contracts";
import type { AgentProbe } from "../../state/store";
import {
  EMPTY_DRAFT, age, ago, appendPage, canSubmit, checksPhrase, dropComment, isKept, isOwnRequest, keepFinding, keepSummary, latestExchange, mergeFact,
  postsLine, readQuery, reviewBlocked, reviewPayload, reviewRun, reviewerCatalog, reviewerRows,
} from "./code-review-model";
import { fileTree, filterFiles, treeRows } from "./file-tree";

const ref = { owner: "acme", repo: "widgets", number: 42 };
const row = (number: number, owner = "acme"): PrSummary => ({
  ref: { owner, repo: "widgets", number }, title: `#${number}`, url: "", state: "open", draft: false, author: "mara", createdAt: 0, updatedAt: 0,
});

describe("the column", () => {
  it("dates a row in a few characters", () => {
    const now = Date.UTC(2026, 9, 5);
    expect([0, 59_000, 5 * 60_000, 3 * 3_600_000, 2 * 86_400_000, 150 * 86_400_000, 800 * 86_400_000].map((d) => age(now - d, now)))
      .toEqual(["now", "now", "5m", "3h", "2d", "5mo", "2y"]);
  });

  it("says how long ago as a phrase, and a moment ago as just now", () => {
    // THE MUTANT: "now ago" — the review panel's head said it for every run that had just finished.
    const now = Date.UTC(2026, 9, 5);
    expect([30_000, 5 * 60_000, 2 * 86_400_000].map((d) => ago(now - d, now))).toEqual(["just now", "5m ago", "2d ago"]);
  });

  it("reads a pasted link as an address and anything else as words", () => {
    expect(readQuery("  ")).toEqual({ kind: "none" });
    expect(readQuery("https://github.com/acme/widgets/pull/42/files")).toEqual({ kind: "ref", ref });
    expect(readQuery("acme/widgets#42")).toEqual({ kind: "ref", ref });
    expect(readQuery(" tokenizer stream ")).toEqual({ kind: "search", query: "tokenizer stream" });
  });

  it("adds a further page without listing a request twice, whatever case its name came back in", () => {
    // THE MUTANT: a plain concat — a request updated between the two reads sorts into both pages.
    const held = [row(1), row(2)];
    expect(appendPage(held, { prs: [row(2, "ACME"), row(3)], nextCursor: null, total: 3 }).map((p) => p.ref.number)).toEqual([1, 2, 3]);
  });
});

describe("the request's facts", () => {
  const base = { state: "open", draft: false, mergeable: "mergeable", mergeState: "clean", decision: null, base: "main" } as const;
  it("says whether it can merge, reading mergeable and the merge state together", () => {
    expect(mergeFact(base)).toEqual({ tone: "ok", text: "Can merge without conflicts" });
    expect(mergeFact({ ...base, mergeable: "conflicting", mergeState: "dirty" }).tone).toBe("bad");
    expect(mergeFact({ ...base, mergeable: "unknown" }).text).toBe("GitHub is still checking whether it can merge");
    // No conflicts is not "can merge" while a review is owed.
    expect(mergeFact({ ...base, mergeState: "blocked", decision: "review_required" })).toEqual({ tone: "wait", text: "Blocked until it has an approving review" });
    expect(mergeFact({ ...base, mergeState: "behind" }).text).toBe("Behind main; needs updating before it can merge");
    expect(mergeFact({ ...base, state: "merged" })).toEqual({ tone: "quiet", icon: "merged", text: "Merged" });
    expect(mergeFact({ ...base, state: "closed" })).toEqual({ tone: "quiet", icon: "prClosed", text: "Closed without merging" });
    expect(mergeFact(base).icon).toBeUndefined();
  });

  it("says a request's checks in one phrase, for each state a row shows", () => {
    const c = (state: PrCheck["state"], phase: PrCheck["phase"] = "done"): PrCheck =>
      ({ name: "x", state, phase, url: null, workflow: null, startedAt: null, completedAt: null, required: false });
    const open = (checks: PrCheck[]) => checksPhrase({ state: "open", checks, mergedAt: null, mergedBy: null });
    const ok = c("success");
    expect(open([ok, ok, ok, c("pending", "running"), c("pending", "running"), c("pending", "queued"), c("pending", "queued")]))
      .toEqual({ tone: "wait", glyph: "work", text: "3 of 7 checks passed · 2 running · 2 queued" });
    // THE MUTANT: count a queued check as running. Nothing has started here, so nothing is running.
    expect(open([c("pending", "queued"), c("pending", "queued"), c("pending", "queued"), c("pending", "queued")]))
      .toEqual({ tone: "wait", glyph: "pending", text: "0 of 4 checks passed · 4 queued" });
    expect(open([ok, c("pending", "running")])).toEqual({ tone: "wait", glyph: "work", text: "1 of 2 checks passed · 1 running" });
    expect(open([ok, c("pending", "queued")])).toEqual({ tone: "wait", glyph: "pending", text: "1 of 2 checks passed · 1 queued" });
    expect(open(Array(7).fill(ok))).toEqual({ tone: "ok", glyph: "checkCircle", text: "All 7 checks passed" });
    expect(open([c("failure"), c("failure"), ok, ok, ok, ok, ok])).toEqual({ tone: "bad", glyph: "errorCircle", text: "2 of 7 checks failed" });
    expect(open([c("failure"), c("pending", "running"), c("pending", "running"), c("pending", "queued")]))
      .toEqual({ tone: "bad", glyph: "errorCircle", text: "1 failed · 2 running · 1 queued" });
    expect(open([c("failure"), c("pending", "running")])).toEqual({ tone: "bad", glyph: "errorCircle", text: "1 failed · 1 running" });
    expect(open([c("failure"), c("pending", "queued")])).toEqual({ tone: "bad", glyph: "errorCircle", text: "1 failed · 1 queued" });
    expect(open([])).toEqual({ tone: "quiet", glyph: null, text: "No checks" });
    expect(open([ok, c("skipped")]).text).toBe("1 of 2 checks passed · 1 skipped");
    const now = 10 * 60_000;
    expect(checksPhrase({ state: "merged", checks: [c("failure")], mergedAt: now - 2 * 60_000, mergedBy: "octo" }, now))
      .toEqual({ tone: "ok", glyph: "merged", text: "Merged by @octo · 2m ago" });
    expect(checksPhrase({ state: "closed", checks: [], mergedAt: null, mergedBy: null }))
      .toEqual({ tone: "quiet", glyph: "prClosed", text: "Closed without merging" });
  });

  it("knows the author's own request, in any case", () => {
    expect(isOwnRequest({ author: "Carlton" } as PrDetail, "carlton")).toBe(true);
    expect(isOwnRequest({ author: "mara" } as PrDetail, "carlton")).toBe(false);
    expect(isOwnRequest({ author: null } as PrDetail, "carlton")).toBe(false);
  });
});

describe("the reviewer", () => {
  const probed = (kind: AgentProbe["kind"], models?: { id: string; label: string }[]): AgentProbe =>
    ({ kind, available: true, version: "1", loggedIn: true, reason: null, ...(models ? { models } : {}) });
  const luna = { id: "gpt-6-luna", label: "GPT-6 Luna" };
  const probe = [probed("codex", [luna]), probed("acp:cursor", [luna, { id: "composer-2", label: "Composer 2" }]), probed("fake")];

  it("is offered only what a read-only reviewer can run, by the routes that can run it", () => {
    const rows = reviewerRows({ kind: "claude", model: null, agentProbe: probe, favorites: [] });
    // Claude's models, Codex's and the scripted agent's — never one only Cursor runs, which `review`
    // would refuse. THE MUTANT: the rows unfiltered.
    expect(new Set(rows.map((r) => r.kind))).toEqual(new Set(["claude", "codex", "fake"]));
    expect(rows.some((r) => r.label === "Composer 2")).toBe(false);
    // GPT-6 Luna runs through Codex and through Cursor; a reviewer is offered Codex alone, so the
    // picker's row draws no Cursor route beside it. THE MUTANT: routes left as modelRows gave them.
    expect(rows.find((r) => r.label === "GPT-6 Luna")).toMatchObject({ kind: "codex", harnesses: ["codex"], alternates: [] });
    // A pick of no model runs the CLI's default, so its Default row is the one ticked; a pinned one is
    // the one row ticked, and the scripted agent's, added after, never is.
    expect(rows.filter((r) => r.selected).map((r) => r.label)).toEqual(["Default"]);
    const pinned = reviewerRows({ kind: "claude", model: "claude-opus-5-5", agentProbe: probe, favorites: [] });
    expect(pinned.filter((r) => r.selected).map((r) => r.label)).toEqual(["Claude Opus 5.5"]);
  });

  it("ticks the model the CLI last ran un-pinned for a pick of no model, and keeps the pick unpinned (PR-05)", () => {
    // THE MUTANT: `ran` dropped on the way to modelRows, so the Default row stays ticked though the
    // CLI has said which model it runs.
    const catalog = reviewerCatalog({ pick: { agentKind: "claude", model: null }, agentProbe: probe, favorites: [], info: {},
      effortSupport: {}, fastSupport: {}, ran: "claude-opus-5-5" });
    expect(catalog.rows.filter((r) => r.selected).map((r) => r.label)).toEqual(["Claude Opus 5.5"]);
    expect(catalog.rows.some((r) => r.label === "Default")).toBe(false);
    // Before anything has run un-pinned, today's Default row.
    expect(reviewerRows({ kind: "claude", model: null, agentProbe: probe, favorites: [], ran: null }).filter((r) => r.selected).map((r) => r.label)).toEqual(["Default"]);
  });

  it("lists the scripted agent once, and only where this Realm runs one", () => {
    expect(reviewerRows({ kind: "claude", model: null, agentProbe: probe.slice(0, 2), favorites: [] }).some((r) => r.kind === "fake")).toBe(false);
    const own = reviewerRows({ kind: "fake", model: null, agentProbe: probe, favorites: [] });
    expect(own.filter((r) => r.kind === "fake").map((r) => r.label)).toEqual(["Fake"]);
  });

  it("says why a review cannot start now, or nothing when it can", () => {
    expect(reviewBlocked({ changedFiles: 3 }, true, false)).toBeNull();
    expect(reviewBlocked({ changedFiles: 3 }, true, true)).toBe("A review of this pull request is running — its findings land here when it is done");
    expect(reviewBlocked(null, true, false)).toBe("Nothing to review until the pull request has been read");
    // THE MUTANT: a request with nothing in its diff sent to a reviewer anyway.
    expect(reviewBlocked({ changedFiles: 0 }, true, false)).toBe("This pull request changes no files, so there is nothing to review");
    expect(reviewBlocked({ changedFiles: 3 }, false, false)).toBe("There is no space to run the review in yet");
  });

  it("starts a review at what the body says: the level where the model takes it, fast mode where nothing has said it cannot run", () => {
    const catalog = (kind: AgentProbe["kind"], model: string | null) => reviewerCatalog({ pick: { agentKind: kind, model }, agentProbe: probe, favorites: [], info: {},
      effortSupport: { "claude:claude-sonnet-5": ["low", "medium", "high"], "claude:claude-haiku-4-5": [] }, fastSupport: { "claude:claude-haiku-4-5": false } });
    const opus = { agentKind: "claude" as const, model: "claude-opus-5-5", effort: "max", fastMode: true };
    expect(reviewRun(opus, catalog("claude", "claude-opus-5-5"))).toEqual({ effort: "max", fastMode: true });
    // Max was set under another model, and Sonnet 5 does not take it: its own default runs, as the
    // card shows. THE MUTANT: the held level sent anyway.
    expect(reviewRun({ ...opus, model: "claude-sonnet-5" }, catalog("claude", "claude-sonnet-5")).effort).toBeNull();
    // Claude Code says Haiku takes no level and nothing says it runs fast: it is sent neither, and
    // the body names neither.
    expect(reviewRun({ ...opus, model: "claude-haiku-4-5" }, catalog("claude", "claude-haiku-4-5"))).toEqual({ effort: null, fastMode: false });
    // The scripted agent takes neither.
    expect(reviewRun({ ...opus, agentKind: "fake", model: null }, catalog("fake", null))).toEqual({ effort: null, fastMode: false });
    // A Codex model its catalog has not described has no card to show a level on, so none is sent —
    // what runs is what the body says — and the pick still holds the level for when it has one.
    expect(reviewRun({ agentKind: "codex", model: "gpt-6-luna", effort: "xhigh", fastMode: false }, catalog("codex", "gpt-6-luna")).effort).toBeNull();
  });
});

describe("the review being written", () => {
  const anchored: Finding = { id: "f1", path: "src/a.ts", line: 14, side: "RIGHT", body: "Carry the partial token.", anchored: true };
  const loose: Finding = { id: "f2", path: "README.md", line: 400, side: "RIGHT", body: "Still says it buffers.", anchored: false };

  it("keeps an anchored finding as a line comment and a loose one as a paragraph of the comment, each once", () => {
    let d = keepFinding(EMPTY_DRAFT, anchored);
    d = keepFinding(d, anchored);
    expect(d.comments).toEqual([{ id: "f1", path: "src/a.ts", line: 14, side: "RIGHT", body: "Carry the partial token.", from: "finding" }]);
    d = keepFinding({ ...d, body: "Close.  " }, loose);
    expect(d.body).toBe("Close.\n\n**README.md, line 400** — Still says it buffers.");
    expect(keepFinding(d, loose)).toBe(d);
    expect(isKept(d, "f1") && isKept(d, "f2")).toBe(true);
    expect(dropComment(d, "f1").comments).toEqual([]);
  });

  it("opens the comment with the reviewer's summary only where it is not already there", () => {
    const d = keepSummary({ ...EMPTY_DRAFT, body: "My words." }, "The summary.");
    expect(d.body).toBe("The summary.\n\nMy words.");
    expect(keepSummary(d, "The summary.")).toBe(d);
  });

  it("posts exactly what was written: the event, the comment as typed, each kept line on its side", () => {
    const d = { ...keepFinding(EMPTY_DRAFT, anchored), event: "REQUEST_CHANGES" as const, body: "  Two things.\n" };
    // THE MUTANT: trimming the comment, or dropping `side` — GitHub then hangs a LEFT line on RIGHT.
    expect(reviewPayload(ref, "abc1234", d)).toEqual({
      ref, headSha: "abc1234", event: "REQUEST_CHANGES", body: "  Two things.\n",
      comments: [{ path: "src/a.ts", line: 14, side: "RIGHT", body: "Carry the partial token." }],
    });
  });

  it("says what Submit will post, and refuses an empty comment", () => {
    expect(canSubmit({ ...EMPTY_DRAFT, body: " \n" })).toBe(false);
    const d = { ...keepFinding(EMPTY_DRAFT, anchored), event: "APPROVE" as const, body: "LGTM" };
    expect(postsLine(ref, d, "carlton")).toBe("Posts an approval with 1 line comment to acme/widgets#42 as @carlton.");
    expect(postsLine(ref, { ...EMPTY_DRAFT, body: "x" }, null)).toBe("Posts a comment to acme/widgets#42.");
  });
});

describe("the file tree", () => {
  const f = (path: string, additions = 1, deletions = 0): PrFile => ({ path, oldPath: null, status: "modified", additions, deletions, patch: "text" });
  const files = [f("README.md", 8, 8), f("lib/src/ui/views/a.dart", 40, 23), f("lib/src/ui/views/b.dart", 23, 30), f("lib/main.dart", 6, 6), f("test/w_test.dart", 83, 21)];

  it("puts folders first, folds a single-child chain into one row, and sums each folder's lines", () => {
    const tree = fileTree(files);
    expect(tree.map((n) => n.name)).toEqual(["lib", "test", "README.md"]);
    const lib = tree[0] as Extract<(typeof tree)[number], { kind: "dir" }>;
    expect(lib).toMatchObject({ additions: 69, deletions: 59 });
    // `src/ui/views` holds only itself all the way down: one row, not three.
    expect(lib.children.map((n) => n.name)).toEqual(["src/ui/views", "main.dart"]);
  });

  it("lists rows depth first, leaving out what a folded folder holds", () => {
    const tree = fileTree(files);
    expect(treeRows(tree, new Set()).map((r) => `${r.depth}:${r.node.name}`)).toEqual([
      "0:lib", "1:src/ui/views", "2:a.dart", "2:b.dart", "1:main.dart", "0:test", "1:w_test.dart", "0:README.md",
    ]);
    expect(treeRows(tree, new Set(["lib"])).map((r) => r.node.name)).toEqual(["lib", "test", "w_test.dart", "README.md"]);
  });

  it("filters on every word of the query, anywhere in the path", () => {
    expect(filterFiles(files, "VIEWS b.d").map((x) => x.path)).toEqual(["lib/src/ui/views/b.dart"]);
    expect(filterFiles(files, "  ")).toHaveLength(5);
  });
});

describe("the answer card's exchange", () => {
  const user = (text: string, ts: number) => ({ kind: "user" as const, text, ts });
  const said = (text: string, ts: number) => ({ kind: "assistant" as const, text, ts }) as never;
  it("is the latest question and what came after it, in the person's own words", () => {
    // THE MUTANTS: the first question instead of the last, or the request's lead line left on.
    const blocks = [user("About pull request acme/widgets#42 (attached): What does it change?", 1), said("The tokenizer.", 2), user("And the tests?", 3), said("Two new ones.", 4)];
    expect(latestExchange(blocks)).toEqual([user("And the tests?", 3), said("Two new ones.", 4)]);
    expect(latestExchange(blocks.slice(0, 2))[0]).toEqual(user("What does it change?", 1));
    expect(latestExchange([])).toEqual([]);
  });
});
