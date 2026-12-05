import { useCallback, useEffect, useRef } from "react";
import { AGENT_SIGNINS_CARD, COMPUTER_ACCESSIBILITY_CARD } from "@realm/contracts";
import type { PermissionDecision } from "../../state/store";
import { useOnScreenMark } from "../../state/requests-on-screen";
import { optionsFor } from "./PermissionCard";
import { isPlanDecision } from "./PlanCard";
import { askCardFor } from "./QuestionCard";
import type { PendingPermission } from "./transcript-model";

/** The key that answers each decision, as a terminal agent prints it beside the choice. */
const KEYS: Record<PermissionDecision, string> = { allow: "y", allow_always: "a", deny: "n" };

/**
 * Whether Terminal view asks this request as a line. Only a permission proper does: a question and a
 * plan keep their cards, and so do the requests whose answers do more than allow or deny (turning on
 * sign-ins, opening Settings), which a key press should not do behind someone's back.
 */
export function asksInline(p: PendingPermission): boolean {
  if (askCardFor(p) || isPlanDecision(p)) return false;
  if (p.toolName === AGENT_SIGNINS_CARD || p.toolName === COMPUTER_ACCESSIBILITY_CARD) return false;
  return optionsFor(p.toolName, p.input).every((o) => !o.turnsOnSignins && !o.opensSignins);
}

/** The key a press means for this request, or null when it means nothing here. */
export function decisionForKey(p: PendingPermission, key: string): PermissionDecision | null {
  const decision = (Object.keys(KEYS) as PermissionDecision[]).find((d) => KEYS[d] === key.toLowerCase());
  return decision && optionsFor(p.toolName, p.input).some((o) => o.decision === decision) ? decision : null;
}

/**
 * A pending permission in Terminal view: the request's title, then `[y] Allow  [a] Allow always
 * [n] Deny` as plain text, the way a terminal agent asks. Each choice is clickable. With `keys` (the
 * first request, in the focused pane), y, a and n answer while nothing is being typed: from the
 * session's empty prompter, or with focus outside any field.
 */
export function TerminalPermission({ permission, keys, onDecide }: {
  permission: PendingPermission; keys: boolean; onDecide: (d: PermissionDecision) => void;
}) {
  const onScreen = useOnScreenMark(permission.requestId);
  const root = useRef<HTMLDivElement | null>(null);
  const setRoot = useCallback((el: HTMLDivElement | null) => { root.current = el; onScreen(el); }, [onScreen]);
  const decide = useRef(onDecide);
  decide.current = onDecide;

  useEffect(() => {
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      const decision = decisionForKey(permission, e.key);
      if (!decision) return;
      const field = e.target instanceof Element ? e.target.closest("input, textarea, select, [contenteditable]") : null;
      if (field) {
        const ownPrompter = field instanceof HTMLTextAreaElement && field.closest(".terminal-prompter") !== null
          && field.closest(".session-pane") === root.current?.closest(".session-pane");
        if (!ownPrompter || field.value !== "") return;
      }
      e.preventDefault();
      decide.current(decision);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, permission]);

  const options = optionsFor(permission.toolName, permission.input);
  return (
    /* data-no-agent: an agent able to press these could approve the request it is blocked on
       (`PermissionCard` carries the reasoning). */
    <div ref={setRoot} className="terminal-view t-ask" role="group" aria-label="Permission request" data-no-agent="permission request">
      <div className="t-block t-permission">
        <span className="g dot" data-state="wait" aria-hidden="true">?</span>
        <div className="x">{permission.title}</div>
        <div className="out">
          <div className="l t-choices">
            {options.map((o) => (
              <button key={o.decision} type="button" className="t-choice" aria-label={o.label} data-decision={o.decision} onClick={() => onDecide(o.decision)}>
                <span className="k">[{KEYS[o.decision]}]</span> {o.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
