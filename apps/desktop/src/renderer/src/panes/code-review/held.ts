import { useCallback, useSyncExternalStore } from "react";
import type { FileDiff, GhStatus, PrDetail, PrFiles, PrRef, PrSection, PrSummary, ReviewerPick } from "@realm/contracts";
import { EMPTY_DRAFT, type ReviewDraft } from "./code-review-model";

/**
 * What the Code Review page keeps between one look at a request and the next, for as long as the
 * window is open: the review being written (so closing the page to check something does not cost the
 * comment), and the reads already made (so coming back to a request draws it at once and reads it
 * again behind). The server holds the real cache; this is only what is already on screen.
 */

const drafts = new Map<string, ReviewDraft>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** The review being written for one request, by `prKey`. */
export function useReviewDraft(key: string): [ReviewDraft, (next: ReviewDraft | ((d: ReviewDraft) => ReviewDraft)) => void] {
  const draft = useSyncExternalStore(subscribe, () => drafts.get(key) ?? EMPTY_DRAFT);
  const set = useCallback((next: ReviewDraft | ((d: ReviewDraft) => ReviewDraft)) => {
    const cur = drafts.get(key) ?? EMPTY_DRAFT;
    const value = typeof next === "function" ? next(cur) : next;
    if (value === EMPTY_DRAFT) drafts.delete(key); else drafts.set(key, value);
    for (const fn of listeners) fn();
  }, [key]);
  return [draft, set];
}

/** Whether a review is being written for any request: it lives here and nowhere else. */
export const reviewDraftHeld = (): boolean => drafts.size > 0;

export const heldDetails = new Map<string, PrDetail>();
/** Files and patches by `<prKey>@<head>`: a push makes a new head, and nothing read at the old one
 *  is shown against the new. */
export const heldFiles = new Map<string, PrFiles>();
export const heldPatches = new Map<string, FileDiff>();
export const heldLines = new Map<string, string[] | null>();
export const atHead = (key: string, headSha: string) => `${key}@${headSha}`;
export const patchId = (key: string, headSha: string, path: string) => `${key}@${headSha}:${path}`;

/** Each profile's reviewer as last read or picked, by profile — what Review with… names in its first
 *  frame. The profile's own copy is the server's (`codeReview.reviewerPick`). */
const reviewers = new Map<string, ReviewerPick>();
export const heldReviewer = (profileId: string): ReviewerPick | null => reviewers.get(profileId) ?? null;
export function useHeldReviewer(profileId: string): [ReviewerPick | null, (pick: ReviewerPick) => void] {
  const pick = useSyncExternalStore(subscribe, () => heldReviewer(profileId));
  const hold = useCallback((next: ReviewerPick) => {
    reviewers.set(profileId, next);
    for (const fn of listeners) fn();
  }, [profileId]);
  return [pick, hold];
}

/** A list as the column last drew it. */
export type Listed = { prs: PrSummary[]; next: string | null; state: "loading" | "ready" | "error"; error: string | null };

/** The page as it was put away: what gh last said, the request on screen, the pinned requests and
 *  the lists, whether the team's was open, the tab each request was left on, and how Changes was being
 *  read. gh's answer and the pins are what the page's first frame is drawn from — its column is the
 *  sidebar's, and a page that drew itself before knowing would hand the column over a few frames late,
 *  or grow a Pinned section under the rows already there. */
export const pageHeld = {
  status: null as GhStatus | null,
  /** By profile: pins are each profile's own. */
  pins: {} as Record<string, PrSummary[]>,
  selection: null as PrRef | null,
  lists: {} as Partial<Record<PrSection, Listed>>,
  teamOpen: false,
  tabs: new Map<string, "summary" | "changes">(),
  view: { split: true, tree: true },
};

/** The profiles whose review instructions are typed into and not saved. The popover holds the typing
 *  in its own state; this is only so the unload guard knows it is there. */
const instructionsTyped = new Set<string>();
export function holdInstructionsEdit(profileId: string): () => void {
  instructionsTyped.add(profileId);
  return () => { instructionsTyped.delete(profileId); };
}
export const reviewInstructionsEdited = (): boolean => instructionsTyped.size > 0;

/** Everything above, forgotten — what a new window starts from, and what each test does. */
export function forgetHeld(): void {
  drafts.clear();
  instructionsTyped.clear();
  for (const m of [heldDetails, heldFiles, heldPatches, heldLines, reviewers]) m.clear();
  Object.assign(pageHeld, { status: null, pins: {}, selection: null, lists: {}, teamOpen: false, tabs: new Map(), view: { split: true, tree: true } });
  for (const fn of listeners) fn();
}
