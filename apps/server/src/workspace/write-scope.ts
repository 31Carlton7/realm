import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Session, Space } from "@realm/contracts";
import type { ProviderCallContext } from "../mcp/gateway";
import { err } from "../mcp/tool-result";

/**
 * Where the workspace's write tools may reach, shared so each one draws the line in the same place.
 *
 * The caller's space is read from its session row, not from `ctx.spaceId`: the row is what a move
 * changes first, and the profile it names is the boundary every one of these tools stops at. Another
 * profile's spaces and sessions are answered as not there at all, as `space_list` has it.
 *
 * A delegated child (an `agent_run`, `browser_agent_run` or reviewer session) changes nothing of
 * Realm's: it reports to the session that started it, and a background agent must not rearrange the
 * person's workspace where nobody is watching.
 */
export type WriteScopeDeps = {
  sessions: { get(id: string): Session | null };
  spaces: { get(id: string): Space | null };
  delegated: { isChild(sessionId: string): boolean };
};

/** The refusal for a delegated child, or null for any other session. */
export function refuseIfDelegated(d: WriteScopeDeps, sessionId: string, nothing: string): CallToolResult | null {
  if (!d.delegated.isChild(sessionId)) return null;
  return err(`refused: a delegated agent may not change Realm's spaces or sessions. Report back to the session that delegated to you, and it can ask the person. ${nothing}`);
}

/** The caller's own space, as its session row has it now. */
export function callerSpace(d: WriteScopeDeps, ctx: ProviderCallContext): { space: Space; session: Session } | { error: CallToolResult } {
  const session = d.sessions.get(ctx.sessionId);
  const space = session ? d.spaces.get(session.spaceId) : null;
  if (!session || !space) return { error: err("this session's space is gone.") };
  return { space, session };
}

/** A space of the caller's profile, or the refusal that says there is none by that id. */
export function spaceInProfile(d: WriteScopeDeps, mine: Space, spaceId: string): { space: Space } | { error: CallToolResult } {
  if (spaceId === mine.id) return { space: mine };
  const other = d.spaces.get(spaceId);
  if (!other || other.profileId !== mine.profileId) return { error: err(`there is no space ${spaceId} in this profile; space_list lists the ones there are. Nothing changed.`) };
  return { space: other };
}

/** A session in a space of the caller's profile, with that space, or the refusal that says there is none. */
export function sessionInProfile(d: WriteScopeDeps, mine: Space, sessionId: string): { session: Session; space: Space } | { error: CallToolResult } {
  const session = d.sessions.get(sessionId);
  const space = session ? d.spaces.get(session.spaceId) : null;
  if (!session || !space || space.profileId !== mine.profileId)
    return { error: err(`there is no session ${sessionId} in this profile; sessions_list shows each one's id. Nothing changed.`) };
  return { session, space };
}
