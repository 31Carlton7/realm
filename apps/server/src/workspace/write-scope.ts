import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ExecutionSandboxPrefs, Session, Space } from "@realm/contracts";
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

/** Each posture's reach: an agent in a higher one may write or run more of the Mac. */
const POSTURE_REACH: Record<ExecutionSandboxPrefs["posture"], number> = { "read-only": 0, "workspace-write": 1, off: 2 };

/**
 * Why an agent may not carry work from `from` into `to`, or null. A space is a sandbox boundary as
 * well as a list: an agent that started in a space confined to its folder, or kept off the network,
 * must not land in one that is not on an agent's say-so, since the card asks about a space, not a
 * sandbox. The person can still move it from the sidebar, where the space's settings are in view.
 */
export function sandboxLoosens(sandbox: { prefsFor(spaceId: string): { prefs: ExecutionSandboxPrefs } }, from: Space, to: Space): string | null {
  const a = sandbox.prefsFor(from.id).prefs, b = sandbox.prefsFor(to.id).prefs;
  const posture = POSTURE_REACH[b.posture] > POSTURE_REACH[a.posture];
  const network = b.network && !a.network;
  if (!posture && !network) return null;
  const what = [posture ? `its sandbox is ${b.posture} where "${from.name}"'s is ${a.posture}` : null, network ? `it reaches the network where "${from.name}" does not` : null].filter(Boolean).join(", and ");
  return `refused: "${to.name}" gives its agents more reach than "${from.name}" (${what}), so an agent may not carry work there. Ask the person to do it from the sidebar.`;
}

/**
 * A zero-width joiner between two emoji, as in 👩🏽‍💻 or 🏳️‍🌈: the one format character (`\p{Cf}`)
 * ordinary text needs. It joins glyphs and has no direction, so it cannot make a card read
 * differently from what it does. Every other format character is refused: the bidi controls (U+202E
 * and kin) reorder what the card shows, and the zero-width and tag characters hide text in it. The
 * tags are what spell England's, Scotland's and Wales's flags, which go with them; they are also the
 * usual way to smuggle invisible words to a model, so they stay out.
 */
const EMOJI_JOINER = String.raw`(?<=\p{Extended_Pictographic}[\u{FE0F}\u{1F3FB}-\u{1F3FF}]?)\u{200D}(?=\p{Extended_Pictographic})`;

/** Text with no invisible formatting characters, line breaks allowed: a prompt a card quotes. */
export const NO_FORMAT_CHARS = new RegExp(String.raw`^(?:[^\p{Cf}]|${EMOJI_JOINER})*$`, "u");

/** One line (no line or paragraph separators either), no control or invisible formatting characters: a name ends up in a card title and the sidebar. */
export const PLAIN_LINE = new RegExp(String.raw`^(?:[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|${EMOJI_JOINER})*$`, "u");
export const PLAIN_LINE_MESSAGE = "one line, no control or invisible formatting characters";
