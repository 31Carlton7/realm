import { z } from "zod";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { HexColorSchema, SPACE_ICONS, type Skill, type Space } from "@realm/contracts";
import type { ProviderCallContext } from "../mcp/gateway";
import { err, ok, parseArgs } from "../mcp/tool-result";
import { askCard, refuseUnlessPersonTurn, type AgentWriteGateDeps, type AgentWriteRule } from "../mcp/agent-gate";
import type { BrowserPermissionBroker } from "../browsers/permissions";
import type { RpcServer } from "../rpc/server";
import type { WorkspaceToolGroup } from "./agent-tools";
import { PLAIN_LINE, PLAIN_LINE_MESSAGE, callerSpace, refuseIfDelegated, spaceInProfile, type WriteScopeDeps } from "./write-scope";

/**
 * `space_update` and `space_skills_set`: a space's name, icon and colour, as its settings sheet
 * changes them, and which skills it hands its agents, as its Skills page switches them.
 *
 * The same gate as the session tools (`session-manage.ts`): no delegated child, only in a turn the
 * person started, then a card — shown always when the space is not the caller's own.
 *
 * `space_update` never moves a space to another profile. `spaces.update` can, and the field is left
 * out of this tool on purpose: a profile is the boundary every workspace tool is scoped by, so an
 * agent that could move a space across it could hand a space's sessions and memory to another part
 * of the person's life. The strict schema refuses `profileId` as an unknown key.
 *
 * Turning a skill ON always shows its card, Full access included. A skill is instructions and scripts
 * every agent of the space is handed from its next start, and one may pre-approve tools for them, so
 * an agent that could switch one on unseen could hand every later session more than it was given.
 * Turning one off only takes something away.
 */
export type SpaceManageDeps = AgentWriteGateDeps & WriteScopeDeps & {
  spaces: WriteScopeDeps["spaces"] & {
    list(profileId: string): Space[];
    update(input: { id: string; name?: string; icon?: string; color?: string }): Space;
  };
  skills: {
    list(spaceId: string): { skills: Skill[] };
    setEnabled(spaceId: string, id: string, enabled: boolean): void;
  };
  broker: Pick<BrowserPermissionBroker, "gate">;
  rpc: Pick<RpcServer, "broadcast">;
};

const SPACE_ID = { spaceId: { type: "string", description: "a space of this profile, from space_list; default the one you run in" } };

const UpdateArgs = z.object({
  spaceId: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(120).regex(PLAIN_LINE, PLAIN_LINE_MESSAGE).optional(),
  icon: z.string().refine((i) => (SPACE_ICONS as readonly string[]).includes(i) || (/^emoji:\S{1,16}$/u.test(i) && PLAIN_LINE.test(i)), { message: "one of the space icon names, or emoji:<emoji> with no invisible formatting characters" }).optional(),
  color: HexColorSchema.optional(),
}).strict().refine((a) => a.name !== undefined || a.icon !== undefined || a.color !== undefined, { message: "give name, icon, color, or any of them" });
const SkillsArgs = z.object({
  spaceId: z.string().min(1).optional(),
  skill: z.string().trim().min(1),
  enabled: z.boolean(),
}).strict();

const TOOLS: Tool[] = [
  {
    name: "space_update",
    description:
      `Rename a space, or change its icon or colour, as the space's settings do — when the user asks ("rename this space and make it green"). Give any of \`name\`, \`icon\` (${SPACE_ICONS.join(", ")}, or emoji:<emoji>) and \`color\` (#rrggbb). Defaults to the space you run in; give \`spaceId\` for another of this profile. It never moves a space to another profile, deletes, or reorders one. A name another space of the profile already has is refused. Only in a turn the user started; asks the user first unless you are in Full access, and always for a space other than yours.`,
    inputSchema: {
      type: "object",
      properties: {
        ...SPACE_ID,
        name: { type: "string", description: "the space's new name" },
        icon: { type: "string", description: `one of: ${SPACE_ICONS.join(", ")}; or emoji:<emoji>` },
        color: { type: "string", description: "#rrggbb" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "space_skills_set",
    description:
      "Turn a skill on or off in a space, as its Skills page does: a skill that is on is handed to the space's agents from their next start. Give `skill` (its id or its name, as realm_capabilities lists the space's skills) and `enabled`. Defaults to the space you run in; give `spaceId` for another of this profile. It only switches a skill that is already there; it cannot add, edit or remove one. Only in a turn the user started; asks the user first unless you are in Full access, and always to turn a skill on or to change a space other than yours.",
    inputSchema: {
      type: "object",
      properties: {
        ...SPACE_ID,
        skill: { type: "string", description: "the skill's id or name" },
        enabled: { type: "boolean", description: "true to turn it on, false to turn it off" },
      },
      required: ["skill", "enabled"],
      additionalProperties: false,
    },
  },
];

export function createSpaceManageTools(d: SpaceManageDeps): WorkspaceToolGroup {
  return {
    tools: TOOLS,
    handlers: {
      space_update: async (ctx, raw) => update(d, ctx, raw),
      space_skills_set: async (ctx, raw) => skillsSet(d, ctx, raw),
    },
  };
}

/** A non-child caller, a space of its profile, and the person's turn; or the refusal. */
function resolve(d: SpaceManageDeps, ctx: ProviderCallContext, spaceId: string | undefined, words: AgentWriteRule): { mine: Space; space: Space } | { error: CallToolResult } {
  const child = refuseIfDelegated(d, ctx.sessionId, words.nothing); if (child) return { error: child };
  const me = callerSpace(d, ctx); if ("error" in me) return me;
  const found = spaceInProfile(d, me.space, spaceId ?? me.space.id); if ("error" in found) return found;
  const notTheirs = refuseUnlessPersonTurn(d, ctx.sessionId, words); if (notTheirs) return { error: notTheirs };
  return { mine: me.space, space: found.space };
}

async function update(d: SpaceManageDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const nothing = "Nothing changed.";
  if (raw && typeof raw === "object" && Object.hasOwn(raw, "profileId"))
    return err(`refused: space_update never moves a space to another profile; the user can, from the space's settings. ${nothing}`);
  const args = parseArgs(UpdateArgs, raw); if ("error" in args) return args.error;
  const r = resolve(d, ctx, args.value.spaceId, { rule: "Spaces are renamed or restyled", where: "this chat", nothing }); if ("error" in r) return r.error;
  const { space, mine } = r;
  const { name, icon, color } = args.value;
  if (name !== undefined) {
    const twin = d.spaces.list(space.profileId).find((s) => s.id !== space.id && s.name.trim().toLowerCase() === name.toLowerCase());
    if (twin) return err(`refused: there is already a space "${twin.name}" in this profile (spaceId ${twin.id}); pick another name. ${nothing}`);
  }
  const changes = [
    name !== undefined && name !== space.name ? `rename it "${name}"` : null,
    icon !== undefined && icon !== space.icon ? `icon ${icon}` : null,
    color !== undefined && color.toLowerCase() !== space.color.toLowerCase() ? `colour ${color}` : null,
  ].filter((c): c is string => c !== null);
  if (changes.length === 0) return ok(`The space "${space.name}" is already like that. ${nothing}`);

  const denied = await askCard(d.broker, ctx.sessionId, {
    toolKey: "space_update", title: `Space "${space.name}": ${changes.join(", ")}`,
    input: { spaceId: space.id, ...(name !== undefined ? { name } : {}), ...(icon !== undefined ? { icon } : {}), ...(color !== undefined ? { color } : {}) },
    always: space.id !== mine.id,
  });
  if (denied) return denied;
  // Still this profile's: a space moved to another profile while the card was open is not this agent's.
  const again = spaceInProfile(d, mine, space.id); if ("error" in again) return again.error;
  const after = d.spaces.update({ id: space.id, ...(name !== undefined ? { name } : {}), ...(icon !== undefined ? { icon } : {}), ...(color !== undefined ? { color } : {}) });
  d.rpc.broadcast("spaces.changed", {});
  return ok(`The space "${after.name}" (spaceId ${after.id}) now has ${changes.join(", ")}. It was named "${space.name}", icon ${space.icon}, colour ${space.color}; space_update with those puts it back.`);
}

async function skillsSet(d: SpaceManageDeps, ctx: ProviderCallContext, raw: unknown): Promise<CallToolResult> {
  const args = parseArgs(SkillsArgs, raw); if ("error" in args) return args.error;
  const nothing = "Nothing changed.";
  const r = resolve(d, ctx, args.value.spaceId, { rule: "Skills are switched", where: "this chat", nothing }); if ("error" in r) return r.error;
  const { space, mine } = r;
  const { skill: wanted, enabled } = args.value;
  const all = d.skills.list(space.id).skills;
  const byId = all.find((s) => s.id === wanted);
  const byName = byId ? [] : all.filter((s) => s.name.toLowerCase() === wanted.toLowerCase());
  if (!byId && byName.length > 1) return err(`${byName.length} skills in "${space.name}" are named "${wanted}"; give one of their ids: ${byName.map((s) => s.id).join(", ")}. ${nothing}`);
  const skill = byId ?? byName[0];
  if (!skill) return err(`there is no skill "${wanted}" in "${space.name}"; realm_capabilities lists the space's skills. ${nothing}`);
  if (skill.enabled === enabled) return ok(`The skill ${skill.name} is already ${enabled ? "on" : "off"} in "${space.name}". ${nothing}`);

  const denied = await askCard(d.broker, ctx.sessionId, {
    toolKey: "space_skills_set", title: `Turn the skill ${skill.name} ${enabled ? "on" : "off"} in "${space.name}"`,
    input: { spaceId: space.id, skill: skill.id, enabled },
    always: enabled || space.id !== mine.id,
  });
  if (denied) return denied;
  const again = spaceInProfile(d, mine, space.id); if ("error" in again) return again.error;
  d.skills.setEnabled(space.id, skill.id, enabled);
  d.rpc.broadcast("skills.changed", { spaceId: space.id });
  return ok(`Turned the skill ${skill.name} (${skill.id}) ${enabled ? "on" : "off"} in "${space.name}". Its agents ${enabled ? "get" : "lose"} it from their next start; space_skills_set with enabled ${!enabled} undoes it.`);
}
