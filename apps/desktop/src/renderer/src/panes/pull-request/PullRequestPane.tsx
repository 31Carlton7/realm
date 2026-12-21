import { Icon } from "@realm/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { GH_LOGIN_COMMAND, prKey, prUrl, type Item, type PrDetail, type PrLive, type PrRef } from "@realm/contracts";
import { CommandCopy } from "../../components/CommandCopy";
import { EmptyState } from "../../components/EmptyState";
import { LoadingMark } from "../../components/LoadingMark";
import { Menu } from "../../components/Menu";
import { useDissolve } from "../../components/ScrollFades";
import { Spinner } from "../../components/Spinner";
import { useApp } from "../../state/store";
import { codeReview } from "../code-review/code-review-api";
import { ago, checksPhrase, mergeFact, type ChecksGlyph, type Fact } from "../code-review/code-review-model";
import { PrChecks, useCheckClock } from "../code-review/PrChecks";
import { FACT_ICON, PrComments, PrReviewers, StatePill } from "../code-review/PrSummary";
import { usePrLive, type PrLiveError } from "../code-review/pr-live";
import { openInCodeReview } from "../diff/PrStatusRow";
import type { PaneProps } from "../registry";
import { prRefOfItem } from "./pr-item";

/**
 * A pull request beside the session that shipped it: its checks while they run, whether it can merge,
 * who has reviewed, the end of its conversation and the size of its change, kept live by the server's
 * watcher for as long as the tab is open. It reads and never writes: reviewing is Code review's, a
 * click away in its menu.
 */
export function PullRequestPane({ item }: PaneProps) {
  const pr = useMemo(() => prRefOfItem(item), [item.title]);
  if (!pr) return <div className="prt"><NotFound /></div>;
  return <PullRequestTab item={item} pr={pr} />;
}

function NotFound() {
  return <EmptyState icon="prClosed" title="Pull request not found">GitHub has no pull request there, or this account can't see it.</EmptyState>;
}

/** Before the first reading, why there is none, in the page's own shape. */
function NoReading({ error, retry }: { error: PrLiveError; retry: () => void }) {
  const openDestinationPage = useApp((s) => s.openDestinationPage);
  if (error.code === "GH_MISSING") {
    return (
      <EmptyState icon="pullRequest" title="gh isn't installed"
        actions={<button type="button" className="btn" onClick={() => openDestinationPage("code-review-page")}>Set up in Code review</button>}>
        Realm reads pull requests through the GitHub CLI.
      </EmptyState>
    );
  }
  if (error.code === "GH_SIGNED_OUT") {
    return (
      <EmptyState icon="pullRequest" title="gh isn't signed in"
        actions={<button type="button" className="btn" onClick={retry}>Check again</button>}>
        <CommandCopy command={GH_LOGIN_COMMAND} />
      </EmptyState>
    );
  }
  if (error.code === "PR_NOT_FOUND") return <NotFound />;
  return (
    <EmptyState icon="alert" title="GitHub didn't answer" actions={<button type="button" className="btn" onClick={retry}>Try again</button>}>
      {error.message}
    </EmptyState>
  );
}

function PullRequestTab({ item, pr }: { item: Item; pr: PrRef }) {
  const { live, error, retry } = usePrLive(pr, `tab:${item.id}`);
  const detail = useDetail(pr, live);
  if (live) return <Reading item={item} live={live} detail={detail} retry={retry} />;
  return <div className="prt">{error ? <NoReading error={error} retry={retry} /> : <LoadingMark label={`Reading #${pr.number}`} />}</div>;
}

/** The reviews and the conversation, which the watcher does not read: asked once, and again when
 *  the head or the request itself moves. */
function useDetail(pr: PrRef, live: PrLive | null): PrDetail | null {
  const [detail, setDetail] = useState<PrDetail | null>(null);
  const asked = useRef(0);
  const key = prKey(pr);
  const ready = live !== null;
  useEffect(() => {
    if (!ready) return;
    let on = true;
    codeReview.detail(pr, asked.current++ > 0).then((d) => { if (on) setDetail(d); }, () => {});
    return () => { on = false; };
    // `pr` is read through `key`.
  }, [key, ready, live?.headSha, live?.updatedAt]);
  return detail;
}

function Mark({ glyph }: { glyph: ChecksGlyph }) {
  if (glyph === null) return null;
  return glyph === "work" ? <Spinner size={14} /> : <Icon name={glyph} size={14} />;
}

/** The checks in one sentence, or, once it has merged, where it went and who took it. */
function summaryOf(live: PrLive, now: number): Fact & { glyph: ChecksGlyph } {
  if (live.state !== "merged") return checksPhrase(live, now);
  return { tone: "ok", glyph: "merged", text: `Merged into ${live.base}${live.mergedBy ? ` by @${live.mergedBy}` : ""}` };
}

function Reading({ item, live, detail, retry }: { item: Item; live: PrLive; detail: PrDetail | null; retry: () => void }) {
  const openLinkInBrowser = useApp((s) => s.openLinkInBrowser);
  const openDestinationPage = useApp((s) => s.openDestinationPage);
  const closeFromLayout = useApp((s) => s.closeFromLayout);
  const toast = useApp((s) => s.toast);
  const run = useApp((s) => s.run);
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  const more = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const now = useCheckClock(live.checks.some((c) => c.phase === "running"), live.checkedAt);

  const { ref } = live;
  const url = prUrl(ref);
  const openLog = (link: string) => run(() => openLinkInBrowser(link));
  const review = () => openInCodeReview(ref, openDestinationPage);
  const summary = summaryOf(live, now);
  const merge = mergeFact(live);
  const files = detail && `${detail.changedFiles} ${detail.changedFiles === 1 ? "file" : "files"} · +${detail.additions} −${detail.deletions}`;

  return (
    <div className="prt">
      <div ref={scroller} className="prt-body">
        <header className="prt-head">
          <div className="prt-head-line">
            <StatePill detail={live} />
            <h2 className="prt-title">{live.title}</h2>
            <button type="button" className="btn-quiet prt-github" onClick={() => run(() => openLinkInBrowser(url))}>
              <Icon name="github" size={14} />Open on GitHub
            </button>
            <button ref={more} type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={menuOpen}
              aria-label={`More for #${ref.number}`} onClick={() => setMenuOpen((v) => !v)}>
              <Icon name="more" size={14} />
            </button>
          </div>
          {detail && (
            <p className="prt-branches">
              <span className="cr-branch" title="The branch being merged">{detail.headOwner ? `${detail.headOwner}:` : ""}{detail.head}</span>
              <Icon name="arrowRight" size={12} className="cr-head-arrow" />
              <span className="cr-branch" title="The branch it merges into">{detail.base}</span>
            </p>
          )}
        </header>
        {menuOpen && (
          <Menu anchorRef={more} align="right" label={`#${ref.number}`} onClose={() => setMenuOpen(false)} items={[
            { label: "Copy link", icon: <Icon name="link" size={14} />,
              onSelect: () => { void navigator.clipboard.writeText(url).then(() => toast({ tone: "success", text: `Copied the link to #${ref.number}`, icon: "link" })); } },
            { label: "Open in Code review", icon: <Icon name="pullRequest" size={14} />, onSelect: review },
            { label: "Stop watching", icon: <Icon name="close" size={14} />, onSelect: () => run(() => closeFromLayout(item.id)) },
          ]} />
        )}
        <section className="cr-fact prt-section">
          <h3 className="cr-fact-label">Checks</h3>
          <p className="cr-fact-line" data-tone={summary.tone}><Mark glyph={summary.glyph} />{summary.text}</p>
          {live.checks.length > 0 && <PrChecks checks={live.checks} now={now} onLog={openLog} />}
        </section>
        <section className="cr-fact prt-section">
          <h3 className="cr-fact-label">Merge status</h3>
          <p className="cr-fact-line" data-tone={merge.tone}><Icon name={merge.icon ?? FACT_ICON[merge.tone]} size={14} />{merge.text}</p>
          {live.autoMerge && live.state === "open" && <p className="cr-fact-line"><Icon name="merged" size={14} />Merges when checks pass</p>}
        </section>
        {detail && (
          <>
            <section className="cr-fact prt-section">
              <h3 className="cr-fact-label">Reviews</h3>
              <PrReviewers reviewers={detail.reviewers} />
            </section>
            <section className="cr-fact prt-section">
              <h3 className="cr-fact-label">Conversation{detail.comments.total > 0 ? ` · ${detail.comments.total}` : ""}</h3>
              <PrComments comments={detail.comments} />
            </section>
            <section className="cr-fact prt-section">
              <h3 className="cr-fact-label">Files</h3>
              <p className="cr-fact-line prt-files">{files}</p>
              <button type="button" className="btn-quiet prt-review" onClick={review}>Open in Code review</button>
            </section>
          </>
        )}
      </div>
      <Foot live={live} now={now} retry={retry} />
    </div>
  );
}

/**
 * When GitHub last answered. While the request is open the watcher keeps reading it and tells only a
 * reading that changed, so "just now" is what an unchanged answer means; once it has merged or closed
 * nothing reads it again, and the time is the last read's.
 */
function Foot({ live, now, retry }: { live: PrLive; now: number; retry: () => void }) {
  if (live.error !== null) {
    return (
      <p className="prt-foot" role="status">
        <Icon name="alert" size={14} />GitHub didn't answer<span aria-hidden="true">·</span>
        <button type="button" className="btn-quiet prt-retry" onClick={retry}>Retry</button>
      </p>
    );
  }
  return <p className="prt-foot">Checked {live.state === "open" ? "just now" : ago(live.checkedAt, Math.max(now, live.checkedAt))}</p>;
}
