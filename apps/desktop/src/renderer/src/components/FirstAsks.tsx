import { useMemo } from "react";
import { useApp } from "../state/store";
import { firstAsks } from "./first-asks";

/**
 * The three first asks under the first session's prompter. A click fills the prompter and sends
 * nothing. "Pick up where I left off" joins at the head as the import's first sessions land: the row
 * keeps three asks of one height, so the prompter above it does not move, and the keyboard stays put.
 */
export function FirstAsks({ draft, onPick }: { draft: string; onPick: (draft: string) => void }) {
  const latest = useApp((s) => s.importLatest);
  const folderPicked = useApp((s) => s.onboardingFolderPicked);
  const asks = useMemo(() => firstAsks({ latest, folderPicked }), [latest, folderPicked]);
  return (
    <div className="onboarding-asks" role="group" aria-label="First asks">
      {asks.map((ask) => (
        <button key={ask.id} type="button" className="ob-btn lg ghost" data-ask={ask.id} aria-pressed={draft === ask.draft}
          onClick={() => onPick(ask.draft)}>
          <span className="ask-label">{ask.label}</span>
          {ask.detail && <span className="ask-detail">{ask.detail}</span>}
        </button>
      ))}
    </div>
  );
}
