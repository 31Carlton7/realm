import { Icon } from "@realm/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Rating } from "./transcript-model";

/** How long a copy control holds its ✓ before swapping back — ToolCard's and Markdown's beat, so
 *  every copy in the transcript settles at the same pace. */
const COPIED_MS = 1400;

/**
 * The controls under a finished message: the newest answer's bar, always shown, and the row every
 * other finished message (the person's own included) shows only while it is pointed at or holds the
 * keyboard (`hover`).
 *
 * Mounted only once the message is complete, which is the whole design constraint: a bar under a
 * paragraph that is still growing would be pushed down the pane by every delta, and a 26px button
 * the reader has to chase is worth less than the stability it costs. Nothing here has an entrance
 * animation for the same reason the transcript seeds its enter tracker as already-seen — on
 * relaunch every message is complete at once, and forty bars fading in together reads as a fault
 * rather than as forty arrivals.
 */
export function MessageActions({ text, hover = false, onQuote, onRetry, retryBusy = false, rating = null, onRate, onImplementWith, onFork, timing }: {
  text: string;
  /** Hidden until its message is hovered or focused. Its room is kept either way, so showing it
   *  moves no text. */
  hover?: boolean;
  /** Put the whole message in the prompter as a quote, as the selection bar does with a passage.
   *  Absent in the read-only mounts, which draw Copy alone. */
  onQuote?: () => void;
  onFork?: () => void;
  timing?: ReactNode;
  /** Hand this answer to other models — the Agents tab, opened with it as the work. Absent where
   *  there is no tab to open (the read-only mounts). */
  onImplementWith?: () => void;
  /** Present only on the message a retry would land after, and only when there is a user message to
   *  ask again — the bar does not offer a button it cannot honour. */
  onRetry?: () => void;
  /** A turn is in flight. The control stays in place and greys rather than leaving, because a
   *  button that disappears for the seconds a run takes reads as one that was never there. */
  retryBusy?: boolean;
  /** The verdict already on this message, or null for one nobody has judged. Those are three
   *  distinct states, not a boolean — "not rated" is not "rated down". */
  rating?: Rating | null;
  /** Absent in the read-only mounts, which draw the thumbs not at all rather than drawing dead ones. */
  onRate?: (rating: Rating | null) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  };
  return (
    <div className="msg-actions" data-turn-footer={timing ? "" : undefined} data-hover={hover || undefined} role="group" aria-label="Message actions">
      {/* §6 icon swap: both glyphs stay mounted and cross-fade, and the accessible name never
          changes — a tick is a change of state, not a change of control. */}
      <button className="msg-action" aria-label="Copy message" title="Copy"
        data-copied={copied || undefined} onClick={copy}>
        <Icon name="copy" size={16} className="copy-icon" />
        <Icon name="check" size={16} className="copied-icon" />
      </button>
      {onQuote && (
        <button type="button" className="msg-action" aria-label="Quote message" title="Quote in the prompter" onClick={onQuote}>
          <Icon name="quote" size={16} />
        </button>
      )}
      {/* "Retry", not "Regenerate": this asks the question again as a new turn. The answer above it
          stays where it is, because the agent's own context still holds it and a transcript that
          disagreed with what the agent remembers would be the more expensive lie. */}
      {onRetry && (
        <button className="msg-action" aria-label="Retry" title="Ask the last message again"
          disabled={retryBusy} onClick={onRetry}>
          <Icon name="reload" size={16} />
        </button>
      )}
      {onFork && (
        <button type="button" className="msg-action" aria-label="Fork from before this turn"
          title="Fork from before this turn" onClick={onFork}><Icon name="fork" size={16} /></button>
      )}
      {/* Pressing the verdict already showing takes it back, which is why these are `aria-pressed`
          toggles and not a two-way choice: the reader who mis-clicked has somewhere to go, and
          "unrated" stays reachable rather than being a state you can only leave. */}
      {/* The answer as the work for other models — usually a plan this session just wrote. It only
          opens the Agents tab with the text in its composer, but it is the first step of launching
          paid work, so like the composer's send it is no agent's to press (PermissionCard.tsx). */}
      {onImplementWith && (
        <button className="msg-action msg-implement-with" data-no-agent="sub-agent launch" aria-label="Implement with other models" title="Implement with… — hand this to sub-agents on other models"
          onClick={onImplementWith}>
          <Icon name="team" size={16} />
        </button>
      )}
      {onRate && ([["up", "thumbsUp", "Good response"], ["down", "thumbsDown", "Bad response"]] as const).map(([v, icon, label]) => (
        <button key={v} className="msg-action" aria-label={label} title={label}
          aria-pressed={rating === v} onClick={() => onRate(rating === v ? null : v)}>
          <Icon name={icon} size={16} />
        </button>
      ))}
      {timing && <><span className="msg-action-divider" aria-hidden="true" />{timing}</>}
    </div>
  );
}
