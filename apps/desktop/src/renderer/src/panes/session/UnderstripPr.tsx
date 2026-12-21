import { useApp } from "../../state/store";
import { prWords } from "../code-review/code-review-model";
import { useBranchPr } from "../diff/PrStatusRow";

/**
 * The end of the under-strip's words: the checkout's pull request and where it stands, "PR #1072 ·
 * checks running". Nothing is drawn for a checkout with no request. The reading is the one the
 * Changes pane and the Pull request tab hold, and it is watched only while this line is mounted.
 */
export function UnderstripPr({ sessionId, cwd, environmentId }: { sessionId: string; cwd: string; environmentId: string }) {
  const result = useApp((s) => s.shipResults[cwd]);
  const openPullRequest = useApp((s) => s.openPullRequest);
  const run = useApp((s) => s.run);
  const live = useBranchPr(cwd, environmentId, result);
  if (!live) return null;
  const words = prWords(live);
  return (
    <div className="understrip-pr-slot">
      <button type="button" className="understrip-pr" title={`${live.title} (#${live.ref.number})`}
        onClick={() => run(() => openPullRequest(live.ref, { sessionId }))}>
        <span className="understrip-pr-number">· PR #{live.ref.number}</span>
        {" "}
        {words && <span className="understrip-pr-words"><span>· {words}</span></span>}
      </button>
    </div>
  );
}
