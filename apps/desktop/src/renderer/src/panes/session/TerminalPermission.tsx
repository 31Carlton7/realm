import { Fragment } from "react";
import { AGENT_SIGNINS_CARD, COMPUTER_ACCESSIBILITY_CARD, writeAccessLine, type Asker } from "@realm/contracts";
import type { PermissionDecision } from "../../state/store";
import { useOnScreenMark } from "../../state/requests-on-screen";
import { optionsFor, requestCommand } from "./PermissionCard";
import { isPlanDecision } from "./PlanCard";
import { askCardFor, askerLine } from "./QuestionCard";
import type { PendingPermission } from "./transcript-model";

/** A key that answers, and what it answers, in the order the line prints them. */
export type InlineChoice = { key: "y" | "a" | "n"; decision: PermissionDecision; label: string };

/**
 * The choices Terminal view prints for a permission, or null where the request keeps its card: a
 * question or a plan is not a yes-or-no, and the sign-in and Accessibility cards do more than answer.
 */
export function inlineChoices(p: PendingPermission): InlineChoice[] | null {
  if (askCardFor(p) || isPlanDecision(p) || p.toolName === AGENT_SIGNINS_CARD || p.toolName === COMPUTER_ACCESSIBILITY_CARD) return null;
  const options = optionsFor(p.toolName, p.input);
  if (options.some((o) => o.turnsOnSignins || o.opensSignins)) return null;
  return options.map((o): InlineChoice => o.decision === "allow"
    ? { key: "y", decision: "allow", label: "Yes" }
    : o.decision === "deny" ? { key: "n", decision: "deny", label: "No" }
    : { key: "a", decision: "allow_always", label: o.label === "Allow always" ? "Always" : o.label });
}

/** What a bare key press answers on this request, if anything. */
export function inlineDecisionFor(p: PendingPermission, key: string): PermissionDecision | null {
  return inlineChoices(p)?.find((c) => c.key === key.toLowerCase())?.decision ?? null;
}

/**
 * A permission as a terminal agent prints it: the command it would run (else the question) in ink,
 * then the keys that answer it.
 * The prompter answers y, a or n while it is empty (`TerminalPrompter`); each choice is also a click.
 */
export function TerminalPermission({ permission, choices, asker, onDecide }: {
  permission: PendingPermission; choices: readonly InlineChoice[]; asker?: Asker; onDecide: (d: PermissionDecision) => void;
}) {
  // Said to be on screen, so the approval popups leave it out, as they do the card it stands for.
  const onScreen = useOnScreenMark(permission.requestId);
  return (
    /* data-no-agent: an agent able to press these could approve the request it is blocked on (see PermissionCard). */
    <div ref={onScreen} className="terminal-view t-permission" role="group" aria-label="Permission request" data-no-agent="permission request">
      <div className="t-block">
        <span className="g dot" data-state="wait" aria-hidden="true">●</span>
        <div className="x">{asker && <span className="q">{askerLine(asker)} · </span>}{requestCommand(permission) ?? permission.title}{permission.writeRoot && ` · ${writeAccessLine(permission.writeRoot)}`}</div>
        <div className="out">
          <div className="l"><span className="elbow" aria-hidden="true">⎿</span>
            {choices.map((c, i) => (
              <Fragment key={c.key}>
                {i > 0 && "  "}
                <button type="button" className="t-choice" data-decision={c.decision} aria-label={c.label} onClick={() => onDecide(c.decision)}>
                  [<span className="k">{c.key}</span>] {c.label}
                </button>
              </Fragment>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
