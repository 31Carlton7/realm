import { Icon } from "@realm/ui";
import { useEffect, useRef, useState } from "react";
import { parsePrRef, prUrl, type PrLive, type PrRef, type ShipResult } from "@realm/contracts";
import { Menu } from "../../components/Menu";
import { Spinner } from "../../components/Spinner";
import { rpc } from "../../rpc/client";
import { useApp } from "../../state/store";
import { checksPhrase, type ChecksGlyph } from "../code-review/code-review-model";
import { pageHeld } from "../code-review/held";
import { usePrLive } from "../code-review/pr-live";

/** The request a ship opened or found, read off its result before gh is asked again. */
const shippedRef = (result: ShipResult | undefined): PrRef | null =>
  result && (result.pr.state === "created" || result.pr.state === "existing") && result.pr.url ? parsePrRef(result.pr.url) : null;

/**
 * The pull request the checkout's branch has, if any, and its live reading. gh is asked once per
 * checkout and again after each ship. No request, a remote that is not GitHub, and gh missing or
 * signed out all come back as no reading, which is no row.
 */
export function useBranchPr(cwd: string | null, environmentId: string, result: ShipResult | undefined): PrLive | null {
  const [looked, setLooked] = useState<{ cwd: string; ref: PrRef | null } | null>(null);
  useEffect(() => {
    if (!cwd) return;
    let live = true;
    (async () => rpc().call("workspace.pullRequest", { cwd }))().then(
      (r) => { if (live) setLooked({ cwd, ref: r.url ? parsePrRef(r.url) : null }); },
      () => { if (live) setLooked({ cwd, ref: null }); },
    );
    return () => { live = false; };
  }, [cwd, result]);
  const ref = shippedRef(result) ?? (looked && looked.cwd === cwd ? looked.ref : null);
  const { live, error } = usePrLive(ref, `changes:${environmentId}`);
  return ref && live && !error ? live : null;
}

/** Code review, on this request. */
export function openInCodeReview(ref: PrRef, openDestinationPage: (kind: "code-review-page") => void) {
  pageHeld.selection = ref;
  openDestinationPage("code-review-page");
}

const MARK: Record<"merged" | "closed" | "draft" | "open", string> = { merged: "merged", closed: "prClosed", draft: "prDraft", open: "pullRequest" };

function ChecksMark({ glyph }: { glyph: ChecksGlyph }) {
  if (glyph === null) return null;
  return glyph === "work" ? <Spinner size={12} /> : <Icon name={glyph} size={12} />;
}

/** A minute's tick, for a merge's "2m ago": the watcher stops reading a merged request. */
function useMinute(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

/**
 * The branch's pull request on one line under the Meta line: its state's mark, its number and title,
 * and its checks in one phrase. The title takes the slack and is cut last; the phrase's clause after
 * its "·" drops whole before the title loses a letter. `landed`: the row has just taken the place of
 * the ship's "Opened" line.
 */
export function PrStatusRow({ live, landed, owner }: { live: PrLive; landed: boolean; owner: string | null }) {
  const openDestinationPage = useApp((s) => s.openDestinationPage);
  const openPullRequest = useApp((s) => s.openPullRequest);
  const openLinkInBrowser = useApp((s) => s.openLinkInBrowser);
  const toast = useApp((s) => s.toast);
  const run = useApp((s) => s.run);
  const [menuOpen, setMenuOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const now = useMinute(live.state === "merged");
  const [turned, setTurned] = useState(!landed);
  useEffect(() => {
    if (turned) return;
    const frame = requestAnimationFrame(() => setTurned(true));
    return () => cancelAnimationFrame(frame);
  }, [turned]);

  const { ref } = live;
  const state = live.state === "open" && live.draft ? "draft" : live.state;
  const phrase = checksPhrase(live, now);
  const cut = phrase.text.indexOf(" · ");
  const head = cut < 0 ? phrase.text : phrase.text.slice(0, cut);
  const tail = cut < 0 ? null : phrase.text.slice(cut + 3);
  const url = prUrl(ref);
  // Its own tab, beside the session that owns this pane; Code review stays a row of the menu.
  const open = () => run(() => openPullRequest(ref, owner ? { sessionId: owner } : true));

  return (
    <div className="pr-row">
      <button type="button" className="pr-row-open" onClick={open} aria-label={`#${ref.number} ${live.title}, ${phrase.text}`}>
        {/* After a ship the mark turns in on the swap rule, where the "Opened" line was. */}
        <span className="pr-row-mark icon-swap" data-state={state} data-on={turned || undefined}>
          <Icon name={MARK[state]} size={14} className="swap-on" />
        </span>
        <span className="pr-row-number">#{ref.number}</span>
        <span className="pr-row-title">{live.title}</span>
        <span className="pr-row-checks" data-tone={phrase.tone}><ChecksMark glyph={phrase.glyph} />{head}</span>
        {/* The zero-width space is where the clause breaks off onto the line the box clips. */}
        {tail && <span className="pr-row-tail" data-tone={phrase.tone}>{"\u200b"}<span>· {tail}</span></span>}
      </button>
      <button ref={more} type="button" className="icon-btn pr-row-more" aria-haspopup="menu" aria-expanded={menuOpen}
        aria-label={`More for #${ref.number}`} onClick={() => setMenuOpen((v) => !v)}>
        <Icon name="more" size={14} />
      </button>
      {menuOpen && (
        <Menu anchorRef={more} align="right" label={`#${ref.number}`} onClose={() => setMenuOpen(false)} items={[
          { label: "Open on GitHub", icon: <Icon name="github" size={14} />, onSelect: () => run(() => openLinkInBrowser(url)) },
          { label: "Copy link", icon: <Icon name="link" size={14} />,
            onSelect: () => { void navigator.clipboard.writeText(url).then(() => toast({ tone: "success", text: `Copied the link to #${ref.number}`, icon: "link" })); } },
          { label: "Open in Code review", icon: <Icon name="pullRequest" size={14} />, onSelect: () => openInCodeReview(ref, openDestinationPage) },
        ]} />
      )}
    </div>
  );
}
