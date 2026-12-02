import type { DiffSummary } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { KIND_ICON, changePhrase, kindBreakdown, kindCounts } from "../diff/what-changed";

/** Whether the checkout has anything to say — the over-strip's cue to draw itself at all. */
export function hasChanges(changes: DiffSummary | null): changes is DiffSummary {
  return changes !== null && changes.totalFiles > 0;
}

export function WhatChanged({ changes, onOpen }: { changes: DiffSummary | null; onOpen: () => void }) {
  if (!hasChanges(changes)) return null;
  const phrase = changePhrase(changes.files, changes.totalFiles);
  const kinds = kindCounts(changes.files);
  const kind = kinds.length === 1 ? kinds[0]?.kind : undefined;
  const icon = kind && kind !== "code" ? KIND_ICON[kind] : "fileCode";
  return (
    <button type="button" className="composer-status what-changed" onClick={onOpen}
      title={`Review what changed: ${kindBreakdown(changes.files, changes.totalFiles)}`}>
      <Icon name={icon} size={14} />
      <span className="composer-status-label">{phrase}</span>
      <span className="composer-review">Review</span>
    </button>
  );
}
