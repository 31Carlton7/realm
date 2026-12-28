import { COMPUTER_ACCESSIBILITY_CARD, writeAccessLine, type Asker, type SessionListRow } from "@realm/contracts";
import type { NeedsYouRow } from "./sidebar/model";
import { askedCommand, optionsFor } from "../panes/session/PermissionCard";
import { askCardFor } from "../panes/session/QuestionCard";
import { isPlanDecision } from "../panes/session/PlanCard";
import { toolSummary } from "../panes/session/tool-summary";
import type { PendingPermission } from "../panes/session/transcript-model";

/** One card in the approval stack. */
export type Approval = {
  session: SessionListRow;
  spaceId: string;
  since: number;
  permission: PendingPermission;
  /** A permission is answered on the card (Deny, Allow always, Allow). A grant only the person can
   *  give in Settings gets Open Settings beside Not now and Try again. A question or a plan has more
   *  to it than a button can say, so its card opens the session instead. */
  kind: "permission" | "grant" | "open";
  /** Who asks, as the card's head names them. A question carries its own asker. */
  asker: Asker;
  /** The line under the head: what it wants. */
  what: string;
  /** The command or path, for the mono well under it. Empty when there is nothing to show. */
  detail: string;
  /** What the transcript card calls its "always" answer for this tool, or null where it offers none
   *  (`optionsFor`). */
  alwaysLabel: string | null;
  /** The shell command an "Allow always" can be scoped on (`AlwaysScope`), or null where it answers
   *  as the transcript card's does: only Claude keeps scoped rules, and only for Bash. The scripted
   *  agent takes them too, so a live check can draw the line. */
  scopeCommand: string | null;
};

const SCOPED_AGENTS: ReadonlySet<string> = new Set(["claude", "fake"]);

/** What a tool call is asking to do, said the way the card's line says it. A tool not named here is
 *  said by the title its engine gave the request. */
const WHAT: Record<string, string> = {
  Bash: "Run a command", exec_command: "Run a command", Edit: "Edit a file", MultiEdit: "Edit a file", Write: "Write a file",
  NotebookEdit: "Edit a notebook", WebFetch: "Fetch a page",
};

/**
 * The cards the stack shows, oldest first, so the last is the front one.
 *
 * Built from Needs you's waiting rows (`needsYou`) and each session's pending requests, leaving out
 * every request whose own card is on screen in this window — the transcript's card, or the one
 * unfolded under its Needs you row — since that one can already be read and answered where it is.
 */
export function approvalsFrom(
  rows: readonly NeedsYouRow[],
  pendingOf: (sessionId: string) => readonly PendingPermission[] | undefined,
  onScreen: ReadonlySet<string>,
  askerOf: (session: SessionListRow) => Asker,
): Approval[] {
  const out: Approval[] = [];
  for (const row of rows) {
    if (row.status !== "waiting_permission") continue;
    for (const permission of pendingOf(row.session.id) ?? []) {
      if (onScreen.has(permission.requestId)) continue;
      const card = askCardFor(permission);
      if (card?.refused) continue;
      const base = { session: row.session, spaceId: row.spaceId, since: row.since, permission, detail: "", alwaysLabel: null, scopeCommand: null };
      const options = optionsFor(permission.toolName, permission.input);
      if (card) {
        out.push({ ...base, kind: "open", asker: card.asker, what: card.questions[0]!.prompt });
      } else if (permission.toolName === COMPUTER_ACCESSIBILITY_CARD) {
        out.push({ ...base, kind: "grant", asker: askerOf(row.session), what: permission.title, detail: "Settings ▸ Computer use ▸ Accessibility" });
      } else if (isPlanDecision(permission)) {
        out.push({ ...base, kind: "open", asker: askerOf(row.session), what: "Approve the plan" });
      } else if (options.some((o) => o.turnsOnSignins || o.opensSignins)) {
        // The sign-ins offer and invitation answer through Settings, which only their own card does.
        out.push({ ...base, kind: "open", asker: askerOf(row.session), what: permission.title });
      } else {
        // An ACP command is said as a Bash one is: its title IS the command, which the well shows.
        const command = askedCommand(permission);
        out.push({ ...base, kind: "permission", asker: askerOf(row.session), what: command ? WHAT.Bash! : WHAT[permission.toolName] ?? permission.title,
          detail: command ?? (permission.writeRoot ? writeAccessLine(permission.writeRoot) : toolSummary(permission.toolName, permission.input)),
          alwaysLabel: options.find((o) => o.decision === "allow_always")?.label ?? null,
          scopeCommand: SCOPED_AGENTS.has(row.session.agentKind) && permission.toolName === "Bash" && typeof permission.input.command === "string" && permission.input.command.trim()
            ? permission.input.command : null });
      }
    }
  }
  return out;
}
