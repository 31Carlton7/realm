import type { DiffSummary } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { ChangedFilesGlyph } from "./PrompterGlyphs";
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
  return (
    <button type="button" className="composer-status what-changed" onClick={onOpen}
      title={`Review what changed: ${kindBreakdown(changes.files, changes.totalFiles)}`}>
      {kind && kind !== "code" ? <Icon name={KIND_ICON[kind]} size={14} /> : <ChangedFilesGlyph />}
      <span className="composer-status-label">{phrase}</span>
      <span className="composer-review">Review</span>
    </button>
  );
}
