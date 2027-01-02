import { describeLoadError, type BrowserLoadError } from "@realm/contracts";
import { Suspense, useId, useRef } from "react";
import { REALM_MARK_ASPECT, REALM_MARK_PATH, REALM_MARK_VIEWBOX } from "../../components/RealmMark";
import { useDissolve } from "../../components/ScrollFades";
import { Spinner } from "../../components/Spinner";
import { lazyComponent } from "../../lazy-component";
import { offersRunner } from "./runner/runner";

const RunnerGame = lazyComponent(() => import("./runner/RunnerGame").then((m) => m.RunnerGame));

/** Busy state changes the opacity of the entire mark. */
export function ReachMark({ busy }: { busy: boolean }) {
  return (
    <svg className="reach-mark" data-busy={busy || undefined} width={44} height={Math.round(44 * REALM_MARK_ASPECT)}
      viewBox={REALM_MARK_VIEWBOX} aria-hidden="true">
      <path className="reach-mark-shape" fillRule="evenodd" d={REALM_MARK_PATH} />
    </svg>
  );
}

/** An open padlock, drawn in a stroke: a connection Realm will not trust. */
function LockMark({ size = 44 }: { size?: number }) {
  return (
    <svg className="lock-mark" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <rect x="11" y="22" width="26" height="19" rx="5" />
      <path d="M16.5 22v-6.5a7.5 7.5 0 0 1 14.2-3.4" />
      <path d="M24 29v5" />
    </svg>
  );
}

/**
 * A page that did not load, drawn where the page would be.
 *
 * DOM rather than a document loaded into the view, and the view is hidden while it shows. The view is
 * opaque — it has to be, pages assume a white canvas — so a page drawn inside it could never be the
 * pane's own translucent ground: it would be a slab of another colour under the toolbar. Here it is the
 * session pane's ground, in Realm's type and tokens, and it follows the theme, the light face and
 * Reduce motion like everything else in the window. Chromium has already committed the failed address
 * as an entry of its own, so the bar keeps it, Back and Forward walk past it, and Reload retries it.
 *
 * The copy is `describeLoadError`'s, which is also what an agent driving the pane is told.
 */
export function BrowserErrorPage({ error, busy, onReload }: { error: BrowserLoadError; busy: boolean; onReload: () => void }) {
  const page = describeLoadError(error);
  const titleId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  return (
    <div className="browser-error" ref={scroller} role="region" aria-labelledby={titleId} data-mark={page.mark}>
      <div className="browser-error-body">
        {page.mark === "lock" ? <LockMark /> : <ReachMark busy={busy} />}
        <h2 id={titleId} className="browser-error-title">{page.title}</h2>
        <p className="browser-error-reason">{page.reason}</p>
        {page.note && <p className="browser-error-reason">{page.note}</p>}
        {page.tips.length > 0 && (
          <div className="browser-error-try">
            <p>Try:</p>
            <ul>{page.tips.map((tip) => <li key={tip}>{tip}</li>)}</ul>
          </div>
        )}
        <p className="browser-error-code">{error.name}</p>
        {/* Busy while a load is in flight, not disabled: a retry that hangs on a dead host is one the
            person may want to start again, as every browser's error page lets them. */}
        <button type="button" className="btn primary browser-error-reload" aria-busy={busy || undefined} onClick={onReload}>Reload</button>
        {/* Something to do while a dev server comes up or the Wi-Fi comes back, under Reload. */}
        {offersRunner(error.name) && <Suspense fallback={null}><RunnerGame seed={runnerSeed(error.url)} /></Suspense>}
      </div>
    </div>
  );
}

/** The same Realmite runs for the same host, so localhost:3000's runner is always the same one. */
function runnerSeed(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}

/**
 * A page on its way into a pane with nothing to show yet: the loader beside working teammates, in the
 * middle of the page's rectangle, once the wait has gone on long enough to notice (the stylesheet
 * holds it back), so a page that answers at once never shows it. The toolbar's Stop already says a
 * load is in flight, so it is hidden from assistive tech; under reduced motion it is the loader's
 * still pattern.
 */
export function BrowserConnecting() {
  return (
    <div className="browser-connecting" aria-hidden="true">
      <Spinner size={32} />
    </div>
  );
}
