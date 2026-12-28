import { AGENT_SUPPORTS_PERMISSION_MODES, PERMISSION_MODES, isReadOnlyMode, permissionRank, type Session } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, type MouseEvent } from "react";
import { useApp } from "../../state/store";
import { ChipMenu, PermissionWords, permissionIcon, permissionLabel } from "../session/Composer";

/**
 * A sub-agent's access, as far as its lead's goes. A sub-agent is born at its lead's mode or below it
 * and never goes above it (the server's `aboveLead`), so a person who finds one asking about every
 * command can give it the lead's access in one click and no more. These controls are drawn only
 * where that click would change something, and only the person may press them: each carries
 * `data-no-agent`, and the server refuses a call an agent driving the window made.
 */
export type LeadAccess = {
  leadId: string;
  leadTitle: string;
  /** The lead's mode: the most any of its sub-agents may be given. */
  leadMode: string;
  /** This sub-agent's mode now. */
  mode: string;
  /** This sub-agent is below its lead's mode, on a harness Realm can set a mode on. */
  below: boolean;
  /** Every working sub-agent of the lead that is below its mode, this one included when it is. */
  group: readonly string[];
};

const NONE: readonly string[] = [];

/** `childId`'s lead and how its access stands against it, or null for a session nobody delegated with
 *  `agent_start` / `agent_run`. Reads the rows it needs when this window holds only list rows. */
export function useLeadAccess(childId: string): LeadAccess | null {
  const row = useApp((s) => s.sessions[childId] ?? s.allSessions[childId]);
  const leadId = row?.dispatchedBy?.kind === "agent_run" ? row.dispatchedBy.sessionId : null;
  const child = useApp((s) => s.sessions[childId]);
  const lead = useApp((s) => (leadId ? s.sessions[leadId] : undefined));
  const listed = useApp((s) => (leadId ? s.subagents[leadId] !== undefined : false));
  const loadSession = useApp((s) => s.loadSession);
  const loadSubagents = useApp((s) => s.loadSubagents);
  const run = useApp((s) => s.run);
  useEffect(() => { if (leadId && !lead) run(() => loadSession(leadId)); }, [leadId, lead, loadSession, run]);
  useEffect(() => { if (leadId && !child) run(() => loadSession(childId)); }, [leadId, child, childId, loadSession, run]);
  useEffect(() => { if (leadId && !listed) run(() => loadSubagents(leadId)); }, [leadId, listed, loadSubagents, run]);
  // Joined to one string so the hook re-renders only when the group itself changes.
  const groupKey = useApp((s) => {
    if (!leadId || !lead) return "";
    // Only `agent_run` sub-agents: a lead's list also holds its reviews and browser agents, whose
    // `settledAt` is never set and whose mode is not the person's to raise here.
    return (s.subagents[leadId] ?? [])
      .filter((c) => c.session.dispatchedBy?.kind === "agent_run" && c.settledAt === null && raisable(s.sessions[c.session.id] ?? c.session, lead.permissionMode))
      .map((c) => c.session.id).join(",");
  });
  if (!leadId || !lead || !child) return null;
  const below = raisable(child, lead.permissionMode);
  const listedIds = groupKey ? groupKey.split(",") : NONE;
  const group = below && !listedIds.includes(childId) ? [childId, ...listedIds] : listedIds;
  return { leadId, leadTitle: lead.title, leadMode: lead.permissionMode, mode: child.permissionMode, below, group };
}

function raisable(s: Pick<Session, "agentKind" | "permissionMode">, leadMode: string): boolean {
  return AGENT_SUPPORTS_PERMISSION_MODES[s.agentKind] && !isReadOnlyMode(leadMode) && permissionRank(s.permissionMode) < permissionRank(leadMode);
}

/**
 * On a sub-agent's permission card, under its answers: give it its lead's access, which also allows
 * the request the card is showing. Where other sub-agents of the same lead are below it too, a second
 * target gives all of them the same. Nothing at all where the click would change nothing.
 *
 * Quiet by design: Allow is still the card's answer. This is the way out of being asked again.
 * `press` wraps each click, so a card that guards against a stray click can guard these too.
 */
export function RaiseToLead({ childId, requestId, press = (act) => () => act() }: {
  childId: string; requestId?: string;
  press?: (act: () => void) => (e: MouseEvent) => void;
}) {
  const access = useLeadAccess(childId);
  const raiseToLead = useApp((s) => s.raiseToLead);
  const run = useApp((s) => s.run);
  if (!access?.below) return null;
  const level = permissionLabel(access.leadMode);
  const allow = requestId ? { sessionId: childId, requestId } : undefined;
  const others = access.group.length;
  const why = `It never goes above ${access.leadTitle}, the session that started it.`;
  const answers = requestId ? " and allows this request" : "";
  const give = (ids: readonly string[]) => run(() => raiseToLead(ids, access.leadMode, allow));
  return (
    /* data-no-agent: a grant. An agent driving the window that could press this would give itself, or
       a sibling, a mode where nothing is asked again. */
    <div className="raise-to-lead" data-no-agent="sub-agent access">
      {others > 1 ? (
        <>
          <span className="raise-to-lead-lead">Give {level} to</span>
          <button type="button" className="btn ghost sm raise-to-lead-target" onClick={press(() => give([childId]))}
            title={`Raises this sub-agent to ${access.leadTitle}'s mode, ${level},${answers}. ${why}`}>
            This sub-agent
          </button>
          <button type="button" className="btn ghost sm raise-to-lead-target" onClick={press(() => give(access.group))}
            aria-label={`Give all ${others} of ${access.leadTitle}'s sub-agents ${level}`}
            title={`Raises all ${others} of ${access.leadTitle}'s sub-agents that ask more than it does to ${level}${answers}. None goes above ${access.leadTitle}.`}>
            {/* The lead's title is unbounded, so it lives in the label and tooltip, not the line. */}
            All {others} of its lead’s
          </button>
        </>
      ) : (
        <button type="button" className="btn ghost sm raise-to-lead-target" onClick={press(() => give([childId]))}
          title={`Raises it to ${access.leadTitle}'s mode, ${level},${answers}. ${why}`}>
          Give this sub-agent {level}
        </button>
      )}
    </div>
  );
}

/**
 * A sub-agent's permission chip, as a session's prompter draws it, with the rungs up to its lead's
 * mode and none above. Picking the lead's own rung from below is the same raise as the card's, so in
 * Full access the cards it already has up are answered too; any other pick sets the mode, which the
 * server still holds under the lead.
 */
export function SubagentAccessChip({ childId }: { childId: string }) {
  const access = useLeadAccess(childId);
  const setSessionOptions = useApp((s) => s.setSessionOptions);
  const raiseToLead = useApp((s) => s.raiseToLead);
  const run = useApp((s) => s.run);
  const kind = useApp((s) => s.sessions[childId]?.agentKind);
  if (!access || !kind || !AGENT_SUPPORTS_PERMISSION_MODES[kind]) return null;
  const { leadMode, mode, leadTitle } = access;
  const cap = permissionRank(leadMode);
  const items = PERMISSION_MODES.filter((m) => permissionRank(m.id) <= cap).map((m) => ({
    label: m.label, checked: mode === m.id, icon: <Icon name={permissionIcon(m.id)} size={14} />, noAgent: "permission mode",
    onSelect: () => {
      if (m.id === mode) return;
      run(() => (m.id === leadMode && permissionRank(mode) < cap ? raiseToLead([childId], leadMode) : setSessionOptions(childId, { permissionMode: m.id })));
    },
  }));
  const shown = PERMISSION_MODES.some((m) => m.id === mode) ? mode : "default";
  return (
    <span className="subagent-access" data-no-agent="permission mode">
      <ChipMenu ariaLabel="Permission mode" warning={mode === "bypassPermissions"} icon={permissionIcon(shown)} iconSize={14} caret={false}
        title={`Permission mode: ${permissionLabel(mode)}. Up to ${leadTitle}'s, ${permissionLabel(leadMode)}`}
        label={<PermissionWords id={mode} />} items={isReadOnlyMode(leadMode) ? [] : items} />
    </span>
  );
}
