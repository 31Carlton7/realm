import {
  AGENT_SUPPORTS_PLAN_MODE, parsePrRef, prKey, prName,
  type AgentKind, type Finding, type ModelInfo, type PrDetail, type PrLive, type PrPage, type PrRef, type PrSection, type PrSummary, type ReviewerPick,
  type ReviewerState, type ReviewEvent, type ReviewSide, type SubmitReview,
} from "@realm/contracts";
import type { AgentProbe } from "../../state/store";
import type { Block, UserBlock } from "../session/transcript-model";
import {
  effortCurrent, effortOptions, fastModeAvailability, fastModeTip, modelRows,
  type EffortOptions, type FastAvailability, type ModelRow,
} from "../session/model-catalog";

/**
 * The Code Review page's model, as plain functions over plain data: what the column's lists are
 * called and how their pages add up, what the search box was given, the request's facts in the
 * page's words, and the review being written — what Submit will post, built in one place so the
 * line that says what will be posted and the payload that is posted cannot disagree.
 */

export const SECTION_LABEL: Record<PrSection, string> = {
  authored: "Authored by me",
  review: "Needs my review",
  team: "Needs my team's review",
};

/** How long ago, in the column's few characters: "now", "12m", "3h", "2d", "5mo", "2y". */
export function age(ts: number, now = Date.now()): string {
  const m = Math.floor((now - ts) / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24); if (d < 30) return `${d}d`;
  const mo = Math.floor(d / 30); if (mo < 12) return `${mo}mo`;
  return `${Math.floor(d / 365)}y`;
}

/** How long ago, as a phrase: "just now", "12m ago" — never "now ago". */
export function ago(ts: number, now = Date.now()): string {
  const a = age(ts, now);
  return a === "now" ? "just now" : `${a} ago`;
}

/** What the search box holds: nothing, an address (a pasted link, `owner/repo#42`), or words. */
export type ColumnQuery = { kind: "none" } | { kind: "ref"; ref: PrRef } | { kind: "search"; query: string };
export function readQuery(text: string): ColumnQuery {
  const t = text.trim();
  if (!t) return { kind: "none" };
  const ref = parsePrRef(t);
  return ref ? { kind: "ref", ref } : { kind: "search", query: t };
}

/** A further page added to what is held, one row per request: a request that moved between the two
 *  reads (updated, so re-sorted) would otherwise be listed twice. */
export function appendPage(held: readonly PrSummary[], page: PrPage): PrSummary[] {
  const seen = new Set(held.map((p) => prKey(p.ref)));
  return [...held, ...page.prs.filter((p) => !seen.has(prKey(p.ref)))];
}

export const sameRef = (a: PrRef | null | undefined, b: PrRef | null | undefined): boolean => !!a && !!b && prKey(a) === prKey(b);

/* ───────────────────────────── the request's facts ───────────────────────────── */

/** `icon` replaces the tone's own glyph where the state has one of its own (merged, closed). */
export type Fact = { tone: "ok" | "bad" | "wait" | "quiet"; text: string; icon?: "merged" | "prClosed" };

/** Whether it can merge, in a sentence — GitHub's `mergeable` and `mergeStateStatus` read together,
 *  because "no conflicts" and "can merge" are different claims when a review is still required. */
export function mergeFact(d: Pick<PrDetail, "state" | "draft" | "mergeable" | "mergeState" | "decision" | "base">): Fact {
  if (d.state === "merged") return { tone: "ok", icon: "merged", text: "Merged" };
  if (d.state === "closed") return { tone: "quiet", icon: "prClosed", text: "Closed without merging" };
  if (d.mergeable === "conflicting" || d.mergeState === "dirty") return { tone: "bad", text: "Has conflicts that must be resolved" };
  if (d.mergeable === "unknown" || d.mergeState === "unknown") return { tone: "wait", text: "GitHub is still checking whether it can merge" };
  if (d.draft || d.mergeState === "draft") return { tone: "quiet", text: "A draft — not ready to merge yet" };
  if (d.mergeState === "behind") return { tone: "wait", text: `Behind ${d.base}; needs updating before it can merge` };
  if (d.mergeState === "blocked") {
    return { tone: "wait", text: d.decision === "changes_requested" ? "Blocked: changes were requested" : d.decision === "review_required" ? "Blocked until it has an approving review" : "Blocked by a branch rule" };
  }
  if (d.mergeState === "unstable") return { tone: "wait", text: "Can merge, but some checks are failing" };
  return { tone: "ok", text: "Can merge without conflicts" };
}

/** The glyph beside a pull request's one phrase: `work` is the loader, the rest are Icon names. */
export type ChecksGlyph = "work" | "pending" | "checkCircle" | "errorCircle" | "merged" | "prClosed" | null;

/**
 * A pull request's checks in one phrase, for the rows that name a request beside its status: what is
 * running, what failed, or that it merged and who merged it. Merged and closed say so in place of
 * the checks, which no longer decide anything.
 */
export function checksPhrase(live: Pick<PrLive, "state" | "checks" | "mergedAt" | "mergedBy">, now = Date.now()): Fact & { glyph: ChecksGlyph } {
  if (live.state === "merged") {
    const by = live.mergedBy ? ` by @${live.mergedBy}` : "";
    return { tone: "ok", glyph: "merged", text: `Merged${by}${live.mergedAt ? ` · ${ago(live.mergedAt, now)}` : ""}` };
  }
  if (live.state === "closed") return { tone: "quiet", glyph: "prClosed", text: "Closed without merging" };
  const total = live.checks.length;
  if (total === 0) return { tone: "quiet", glyph: null, text: "No checks" };
  const failed = live.checks.filter((c) => c.state === "failure").length;
  const running = live.checks.filter((c) => c.phase === "running").length;
  const queued = live.checks.filter((c) => c.phase === "queued").length;
  const passed = live.checks.filter((c) => c.state === "success").length;
  // What is still to come, running before queued, each said only when there is one.
  const toCome = [running > 0 && `${running} running`, queued > 0 && `${queued} queued`].filter(Boolean).join(" · ");
  if (failed > 0) {
    return { tone: "bad", glyph: "errorCircle", text: toCome ? `${failed} failed · ${toCome}` : `${failed} of ${total} checks failed` };
  }
  // The loader only while something runs; checks that have not started wait on the quiet mark.
  if (toCome) return { tone: "wait", glyph: running > 0 ? "work" : "pending", text: `${passed} of ${total} checks passed · ${toCome}` };
  if (passed === total) return { tone: "ok", glyph: "checkCircle", text: total === 1 ? "The check passed" : `All ${total} checks passed` };
  return { tone: "ok", glyph: "checkCircle", text: `${passed} of ${total} checks passed · ${total - passed} skipped` };
}

/**
 * The request's state in two or three lower-case words, for the one line that has room for no more
 * (the prompter's under-strip). Read off `checksPhrase`'s own glyph, so it can never disagree with the
 * tab or the Changes row: what is running, queued, failing or passed, then merged or closed. A draft
 * says so. A request with no checks says nothing beyond its number.
 */
export function prWords(live: Pick<PrLive, "state" | "draft" | "checks" | "mergedAt" | "mergedBy">): string {
  if (live.state === "open" && live.draft) return "draft";
  switch (checksPhrase(live).glyph) {
    case "merged": return "merged";
    case "prClosed": return "closed";
    case "errorCircle": return "checks failing";
    case "work": return "checks running";
    case "pending": return "checks queued";
    case "checkCircle": return "checks passed";
    case null: return "";
  }
}

export const REVIEWER_STATE_LABEL: Record<ReviewerState, string> = {
  approved: "Approved", changes_requested: "Requested changes", commented: "Commented", dismissed: "Dismissed", pending: "Waiting",
};

/* ─────────────────────────────── the reviewer ─────────────────────────────── */

/** A reviewer runs read-only, so only an agent Realm can hold to that reviews (`review` refuses the
 *  rest on the server, delegation/review.ts's rule). */
export const canReview = (kind: AgentKind): boolean => AGENT_SUPPORTS_PLAN_MODE[kind] === true;

/**
 * The models a reviewer can run on, as the prompter's picker lists them: only an agent's that can
 * review, and only by routes that can — a model Codex and Cursor both run is offered through Codex
 * alone. The scripted agent joins them where this Realm runs one: a check that drives the page has to
 * be able to pick it.
 */
export function reviewerRows({ kind, model, agentProbe, favorites, ran = null }: {
  kind: AgentKind; model: string | null; agentProbe: AgentProbe[]; favorites: readonly string[];
  /** What the agent's CLI last ran un-pinned (`MODEL_DEFAULTS_KEY`), the model a reviewer on no model runs. */
  ran?: string | null;
}): ModelRow[] {
  const reviewable = (rows: ModelRow[]) => rows.filter((r) => canReview(r.kind))
    .map((r) => ({ ...r, harnesses: r.harnesses.filter(canReview), alternates: r.alternates.filter(canReview) }));
  const rows = reviewable(modelRows({ kind, model, agentProbe, canSwitchAgent: true, favorites, ran }));
  if (kind === "fake" || !agentProbe.some((p) => p.kind === "fake")) return rows;
  const scripted = reviewable(modelRows({ kind: "fake", model: null, agentProbe, canSwitchAgent: true, favorites }))
    .filter((r) => r.kind === "fake").map((r) => ({ ...r, selected: false }));
  return [...rows, ...scripted];
}

/** What the reviewer could run on and how, read as the prompter reads it for a session: the
 *  reviewers' rows, the levels the picked model takes and its default, and what is known about its
 *  fast mode before anything has run. */
export type ReviewerCatalog = { rows: ModelRow[]; levels: EffortOptions; fast: FastAvailability; tip: string };

export function reviewerCatalog({ pick, agentProbe, favorites, info, effortSupport, fastSupport, ran = null }: {
  pick: Pick<ReviewerPick, "agentKind" | "model">; agentProbe: AgentProbe[]; favorites: readonly string[]; ran?: string | null;
  /** The model catalog, the levels Claude Code has named per model and its fast-mode answers, as the
   *  store mirrors them. */
  info: Record<string, ModelInfo>; effortSupport: Record<string, string[]>; fastSupport: Record<string, boolean>;
}): ReviewerCatalog {
  const { agentKind: kind, model } = pick;
  const rows = reviewerRows({ kind, model, agentProbe, favorites, ran });
  const levels = effortOptions({ kind, model, agentProbe, info: info[rows.find((r) => r.selected)?.key ?? ""], remembered: effortSupport });
  return { rows, levels, fast: fastModeAvailability({ kind, model, agentProbe, remembered: fastSupport, rows }), tip: fastModeTip(kind, model, agentProbe) };
}

/**
 * How a review started from the pick runs, which is what Review with… says: the level the card shows
 * chosen — one held from another model gives way to this one's own default, which is what the card
 * shows in its place, and so does any level for a model that names none (Haiku, or a Codex model its
 * catalog has not described yet) — and fast mode where it is asked for, of a harness that can be
 * asked, on a model nothing has said cannot run it. Nothing has run on the pick yet, so there is no
 * report to say otherwise. The pick keeps its level either way, for a model that takes it.
 */
export function reviewRun(pick: ReviewerPick, c: ReviewerCatalog): { effort: string | null; fastMode: boolean } {
  const level = effortCurrent({ ...c.levels, value: pick.effort });
  return {
    effort: level.chosen ? level.choice!.id : null,
    fastMode: pick.fastMode && c.fast.state !== "none" && c.fast.state !== "unavailable",
  };
}

/** The reviewer in a sentence, for a tooltip: "Opus 5.5", "Opus 5.5 at XHigh effort in fast mode". */
export const reviewerPhrase = (label: string, level: string | null, fast = false): string =>
  `${label}${level ? ` at ${level} effort` : ""}${fast ? " in fast mode" : ""}`;

/** Why Review with… cannot start a review now, as its tooltip says it — or null when it can. */
export function reviewBlocked(detail: Pick<PrDetail, "changedFiles"> | null, hasPlace: boolean, running: boolean): string | null {
  if (running) return "A review of this pull request is running — its findings land here when it is done";
  if (!detail) return "Nothing to review until the pull request has been read";
  if (detail.changedFiles === 0) return "This pull request changes no files, so there is nothing to review";
  if (!hasPlace) return "There is no space to run the review in yet";
  return null;
}

/** GitHub refuses an author's Approve and Request changes on their own request; a comment is fine. */
export const isOwnRequest = (d: Pick<PrDetail, "author">, login: string | null): boolean =>
  !!login && !!d.author && d.author.toLowerCase() === login.toLowerCase();

/* ─────────────────────────────── the review ─────────────────────────────── */

/** A line comment waiting in the review: a reviewer's finding the person kept, or their own. */
export type DraftComment = { id: string; path: string; line: number; side: ReviewSide; body: string; from: "finding" | "me" };
/** The review being written, per request, until it is posted or let go. `fromBody` is the findings
 *  folded into the comment's text — the unanchored ones, which GitHub would refuse as line comments. */
export type ReviewDraft = { event: ReviewEvent; body: string; comments: DraftComment[]; fromBody: string[] };
export const EMPTY_DRAFT: ReviewDraft = { event: "COMMENT", body: "", comments: [], fromBody: [] };

export const REVIEW_EVENTS: readonly { event: ReviewEvent; label: string; line: string }[] = [
  { event: "COMMENT", label: "Comment", line: "Share feedback or ask questions" },
  { event: "APPROVE", label: "Approve", line: "Endorse merging these changes" },
  { event: "REQUEST_CHANGES", label: "Request changes", line: "Ask for revisions before merging" },
];

/** Ready to post: a comment with words in it, which GitHub wants for every event the page offers. */
export const canSubmit = (draft: ReviewDraft): boolean => draft.body.trim() !== "";

/** Exactly what Submit sends — the comment as typed, every kept line comment on its side. */
export function reviewPayload(ref: PrRef, headSha: string, draft: ReviewDraft): SubmitReview {
  return {
    ref, headSha, event: draft.event, body: draft.body,
    comments: draft.comments.map((c) => ({ path: c.path, line: c.line, side: c.side, body: c.body })),
  };
}

/** The line beside Submit that says what it will do, in the words GitHub will show. */
export function postsLine(ref: PrRef, draft: ReviewDraft, login: string | null): string {
  const verb = REVIEW_EVENTS.find((e) => e.event === draft.event)!.label;
  const lines = draft.comments.length;
  const extra = lines === 0 ? "" : ` with ${lines === 1 ? "1 line comment" : `${lines} line comments`}`;
  return `Posts ${verb === "Comment" ? "a comment" : verb === "Approve" ? "an approval" : "a request for changes"}${extra} to ${prName(ref)}${login ? ` as @${login}` : ""}.`;
}

/** Keep a finding: as a line comment where GitHub will take one, otherwise as a paragraph of the
 *  review's own text that says which line it is about. Keeping one twice changes nothing. */
export function keepFinding(draft: ReviewDraft, f: Finding): ReviewDraft {
  if (draft.comments.some((c) => c.id === f.id) || draft.fromBody.includes(f.id)) return draft;
  if (f.anchored) return { ...draft, comments: [...draft.comments, { id: f.id, path: f.path, line: f.line, side: f.side, body: f.body, from: "finding" }] };
  const para = `**${f.path}, line ${f.line}** — ${f.body}`;
  return { ...draft, body: draft.body.trim() ? `${draft.body.replace(/\s+$/, "")}\n\n${para}` : para, fromBody: [...draft.fromBody, f.id] };
}

export const isKept = (draft: ReviewDraft, id: string): boolean => draft.comments.some((c) => c.id === id) || draft.fromBody.includes(id);

export const dropComment = (draft: ReviewDraft, id: string): ReviewDraft => ({ ...draft, comments: draft.comments.filter((c) => c.id !== id) });

/** The reviewer's summary as the comment's opening, where the person has written nothing yet. */
export function keepSummary(draft: ReviewDraft, summary: string): ReviewDraft {
  const s = summary.trim();
  if (!s || draft.body.includes(s)) return draft;
  return { ...draft, body: draft.body.trim() ? `${s}\n\n${draft.body}` : s };
}

/**
 * A description as the page renders it: GitHub's markdown, less what would reach the network. A
 * picture becomes a link to itself — the window loads no image from the internet — and HTML comments
 * go, as GitHub hides them, since they are mostly a template's instructions to the author.
 */
export function prMarkdown(body: string): string {
  return body
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_m, alt: string, url: string) => `[${alt.trim() || "Image"}](${url})`)
    .replace(/<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi, (_m, url: string) => `[Image](${url})`)
    .trim();
}

/** What the first question about a request was sent with: the request is attached, and this says so. */
const ASK_LEAD = /^About pull request \S+ \(attached\): /;

/**
 * The part of the request's session the page's answer card draws: the latest question and what came
 * after it, with the person's own words as the question rather than the line the first one went with.
 */
export function latestExchange(blocks: readonly Block[]): Block[] {
  const at = blocks.findLastIndex((b) => b.kind === "user");
  if (at < 0) return [];
  const ask = blocks[at] as UserBlock;
  return [{ ...ask, text: ask.text.replace(ASK_LEAD, "") }, ...blocks.slice(at + 1)];
}
