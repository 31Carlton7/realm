import type { Skill } from "@realm/contracts";
import type { IconName } from "@realm/ui";
import { filterSlashCommands, slashLitRow, type SlashCommand } from "./slash-commands";
import { slashSkillGroups, type SlashSkillEntry } from "./slash-skills";

/**
 * The `/` list's layout, in one place for both prompters (the Composer's popover and Terminal view's
 * printed list), so the two can only ever offer the same rows in the same order.
 *
 * A bare `/` is a short menu in three parts, as Claude Desktop lays its own out: a few skills and the
 * way to all of them; the session's own settings, each with the value in force at its end; and the
 * way to every command. Typing after the slash leaves that menu for one ranked list of skills and
 * commands together. "All skills", "All commands" and a setting with choices open in place, with a
 * row at their head that goes back, so the keyboard never leaves the prompt.
 */

/** How many skills a bare `/` shows before "All skills". */
export const SLASH_RECENT_SKILLS = 3;

/** One choice under a setting: a permission rung, a checkout. Its action is the setting's own. */
export type SlashOption = { key: string; label: string; checked?: boolean; icon?: IconName; title?: string; noAgent?: string; onSelect: () => void };

/**
 * A setting of the session's, drawn as a row of the bare `/` list with its value at the end. It is
 * the prompter's own control in another place: `options` are that control's menu rows, opened in
 * place; `run` acts at once, or hands over to the control's own picker where it is a panel rather
 * than a list (the model picker, with its search and effort track), which `opens` says. `noAgent`
 * carries the control's own `data-no-agent`, so a second way to a setting no agent may change is not a
 * way round that refusal.
 */
export type SlashControl = {
  id: string; label: string; value?: string; icon: IconName; title?: string; noAgent?: string;
  options?: SlashOption[]; run?: () => void; opens?: boolean;
};

export type SlashView = "root" | "skills" | "commands" | `control:${string}`;

export type SlashRow =
  | { kind: "skill"; dom: string; skill: Skill }
  | { kind: "view"; dom: string; view: SlashView; label: string }
  | { kind: "control"; dom: string; control: SlashControl }
  | { kind: "command"; dom: string; command: SlashCommand }
  | { kind: "option"; dom: string; option: SlashOption }
  | { kind: "back"; dom: string; label: string };

export type SlashSection = { key: string; label: string | null; rows: SlashRow[] };

export type SlashMenu = {
  view: SlashView;
  sections: SlashSection[];
  /** Every row, in the order drawn — the index the keys step through. */
  rows: SlashRow[];
  /** The row lit with nothing chosen yet; -1 leaves it unlit, so Enter keeps its ordinary meaning. */
  lit: number;
  /** Skills that matched past the cap of the typed list. */
  more: number;
  /** The list's accessible name. */
  label: string;
};

/** A skill row's DOM id — what the textarea's `aria-activedescendant` names. Apart from the commands'
 *  `slash-<id>`, because a skill and a user command may share a name. */
export const slashSkillOptionId = (id: string): string => `slash-skill-${id}`;

const skillRow = (skill: Skill): SlashRow => ({ kind: "skill", dom: slashSkillOptionId(skill.id), skill });
const commandRow = (command: SlashCommand): SlashRow => ({ kind: "command", dom: `slash-${command.id}`, command });

/**
 * The few skills a bare `/` leads with: the ones last used in this space, newest first, then the
 * ones on in the space in the order the full list stands them. Only skills the space can still see.
 */
export function slashRecentSkills(index: readonly SlashSkillEntry[], usedIds: readonly string[], n = SLASH_RECENT_SKILLS): Skill[] {
  const byId = new Map(index.map((e) => [e.skill.id, e.skill]));
  const out: Skill[] = [];
  for (const id of usedIds) {
    const s = byId.get(id);
    if (s && !out.includes(s)) out.push(s);
    if (out.length === n) return out;
  }
  const on = index.filter((e) => e.skill.enabled && !out.includes(e.skill))
    .sort((a, b) => a.source - b.source || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const e of on) {
    out.push(e.skill);
    if (out.length === n) break;
  }
  return out;
}

/** Group the full skill list the way the typed list groups it, with no cap: "All skills" is the one
 *  place every skill the space can see is listed. */
function allSkillSections(index: readonly SlashSkillEntry[], query: string): SlashSection[] {
  return slashSkillGroups(index, query, Infinity).groups.map((g) => ({ key: `skills:${g.key}`, label: g.label, rows: g.skills.map(skillRow) }));
}

/**
 * `skillsOnly` is a `/` in the middle of the draft (`slashQueryAt`'s `start` > 0): only skills, and
 * All skills, are offered there. Commands and the session's settings act on the whole message, and the
 * agents dispatch a command only from its start, so mid-sentence they are not on the list at all. A
 * mid-sentence token that matches no skill gets an empty menu, which the prompters take as closed: a
 * `/` there is as likely to be a path as a skill, and an empty list would only stand in the way. For
 * the same reason the list lights a row by itself there only when what was typed starts a skill's
 * name: `list files in /` or `the route /api` and Enter still send, and an arrow still chooses.
 */
export function buildSlashMenu({ view, query, index, recentIds, commands, controls, skillsOnly = false }: {
  view: SlashView;
  query: string;
  index: readonly SlashSkillEntry[];
  recentIds: readonly string[];
  commands: readonly SlashCommand[];
  controls: readonly SlashControl[];
  skillsOnly?: boolean;
}): SlashMenu {
  const make = (v: SlashView, sections: SlashSection[], lit: number, label: string, more = 0): SlashMenu => {
    const kept = sections.filter((s) => s.rows.length > 0);
    return { view: v, sections: kept, rows: kept.flatMap((s) => s.rows), lit, more, label };
  };
  const back = (label: string): SlashRow => ({ kind: "back", dom: "slash-back", label });

  if (skillsOnly) {
    const q = query.trim();
    if (view === "skills") {
      const sections = allSkillSections(index, q);
      return sections.length === 0 ? make(view, [], -1, "All skills")
        : make(view, [{ key: "back", label: null, rows: [back("All skills")] }, ...sections], 1, "All skills");
    }
    if (q) {
      const skills = slashSkillGroups(index, q);
      const sections = skills.groups.map((g) => ({ key: `skills:${g.key}`, label: g.label, rows: g.skills.map(skillRow) }));
      const label = skills.more > 0 ? `Skills, ${skills.more} more not shown; keep typing to narrow` : "Skills";
      return make("root", sections, skills.prefixed && skills.shown.length > 0 ? 0 : -1, label, skills.more);
    }
    const recent = slashRecentSkills(index, recentIds);
    return make("root", [{ key: "skills", label: "Skills", rows: index.length > 0
      ? [...recent.map(skillRow), { kind: "view", dom: "slash-view-skills", view: "skills", label: "All skills" }] : [] }], -1, "Skills");
  }

  // A setting's choices are not searched: typing there leaves them for the ranked list, so a command
  // typed in full still takes Enter rather than picking whichever choice was lit.
  if (view.startsWith("control:") && query.trim()) view = "root";
  if (view.startsWith("control:")) {
    const control = controls.find((c) => `control:${c.id}` === view);
    if (control?.options) {
      const rows = control.options.map((option): SlashRow => ({ kind: "option", dom: `slash-option-${option.key}`, option }));
      const checked = control.options.findIndex((o) => o.checked);
      return make(view, [{ key: "back", label: null, rows: [back(control.label)] }, { key: "options", label: null, rows }], checked >= 0 ? checked + 1 : 1, control.label);
    }
    view = "root";
  }
  if (view === "skills") {
    const sections = allSkillSections(index, query);
    // Nothing matched: unlit, so Enter sends what was typed rather than going back.
    return make(view, [{ key: "back", label: null, rows: [back("All skills")] }, ...sections], sections.length > 0 ? 1 : query.trim() ? -1 : 0, "All skills");
  }
  if (view === "commands") {
    const matched = filterSlashCommands(commands, query);
    // Lit as the typed list lights it — a command named in full wins — one row down for the back row.
    const lit = slashLitRow(matched, query, 0, false);
    return make(view, [{ key: "back", label: null, rows: [back("All commands")] }, { key: "commands", label: null, rows: matched.map(commandRow) }],
      lit >= 0 ? lit + 1 : query.trim() ? -1 : 0, "All commands");
  }

  const q = query.trim();
  if (q) {
    // Typed: one ranked list of skills and commands, as it always was — the skills by their own
    // ranking, capped, then the commands that start with what was typed.
    const skills = slashSkillGroups(index, q);
    const matched = filterSlashCommands(commands, q);
    const headed = skills.shown.length > 0;
    const sections: SlashSection[] = [
      ...skills.groups.map((g) => ({ key: `skills:${g.key}`, label: g.label, rows: g.skills.map(skillRow) })),
      { key: "commands", label: headed ? "Commands" : null, rows: matched.map(commandRow) },
    ];
    const label = !headed ? "Commands" : skills.more > 0 ? `Skills and commands, ${skills.more} more skills not shown; keep typing to narrow` : "Skills and commands";
    return make("root", sections, slashLitRow(matched, q, skills.shown.length, skills.named), label, skills.more);
  }

  // A bare `/`. With no skills to offer and no setting to show, the commands are the whole list.
  const recent = slashRecentSkills(index, recentIds);
  if (recent.length === 0 && controls.length === 0) {
    return make("root", [{ key: "commands", label: null, rows: commands.map(commandRow) }], commands.length > 0 ? 0 : -1, "Commands");
  }
  return make("root", [
    { key: "skills", label: "Skills", rows: index.length > 0 ? [...recent.map(skillRow), { kind: "view", dom: "slash-view-skills", view: "skills", label: "All skills" }] : [] },
    { key: "session", label: null, rows: controls.map((control): SlashRow => ({ kind: "control", dom: `slash-control-${control.id}`, control })) },
    { key: "more", label: null, rows: commands.length > 0 ? [{ kind: "view", dom: "slash-view-commands", view: "commands", label: "All commands" }] : [] },
  ], 0, "Skills, settings and commands");
}

/** Whether a row opens something in place or beside it, which its chevron and → say. */
export const slashRowOpens = (row: SlashRow | undefined): boolean =>
  !!row && (row.kind === "view" || (row.kind === "control" && (!!row.control.options || !!row.control.opens)));
