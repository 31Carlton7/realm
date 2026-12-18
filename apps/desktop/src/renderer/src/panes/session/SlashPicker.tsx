import type { Skill } from "@realm/contracts";
import { Icon } from "@realm/ui";
import type { RefObject } from "react";
import { ListRow } from "../../components/ListRow";
import { Popover, usePopover } from "../../components/Popover";
import { pickerMaxHeight, usePickerScroller } from "./MentionPicker";
import type { SlashCommand } from "./slash-commands";
import type { SlashSkillGroup } from "./slash-skills";

/** A skill row's DOM id — what the textarea's `aria-activedescendant` names. Apart from the commands'
 *  `slash-<id>`, because a skill and a user command may share a name. */
export const slashSkillOptionId = (id: string): string => `slash-skill-${id}`;

/**
 * The prompter's `/` popover — the same surface, keys and anchoring as the `@`-mention picker,
 * because to the person typing they are one gesture with two sigils.
 *
 * It holds two sections. Skills lead, because a bare `/` is the way to see them and the list is only
 * so tall: they go to the agent, and picking one puts `@<skill>` in the draft, exactly as the `@` list
 * does, and turns it on for the space first when it was off. The commands follow under their own head;
 * they run here and are never sent. The order is the same on a bare `/` and while typing, so rows
 * never swap places between keystrokes. A skill row is told apart from a command by its spark and by
 * the head over it, and an off one says so at its end, so nothing about a pick is a surprise.
 *
 * Focus never moves in here for the same reason it never moves into the mention picker: the user is
 * mid-word in the textarea, so ↑↓/Enter/Tab/Esc arrive through the Composer's own keydown handler
 * and this surface only draws the state. ONE index runs across both sections, skills first, the
 * order they are drawn in. A mouse pick goes through `onMouseDown` preventDefault so the textarea
 * keeps focus and the caret does not jump.
 */
export function SlashPicker({ commands, skillGroups = [], moreSkills = 0, activeIndex, anchorRef, onPick, onPickSkill, onHover, onClose, onPlace }: {
  /** Already filtered by the current query, in the order shown. */
  commands: readonly SlashCommand[];
  /** Already ranked, grouped and capped (`slashSkillGroups`); empty for an agent that cannot be
   *  handed skills, which leaves the section out and the commands alone. */
  skillGroups?: readonly SlashSkillGroup[];
  /** How many more skills matched than are drawn. */
  moreSkills?: number;
  activeIndex: number;
  anchorRef: RefObject<HTMLElement | null>;
  onPick: (command: SlashCommand) => void;
  onPickSkill?: (skill: Skill) => void;
  onHover: (index: number) => void;
  /** Outside pointerdown / Escape (via the popover hook) — the Composer records the dismissal. */
  onClose: () => void;
  onPlace?: (above: boolean) => void;
}) {
  // No entrance and no exit, matching the mention picker: this opens and closes between keystrokes,
  // and a ghost of it trailing the caret while the sentence carries on is noise rather than motion.
  const popover = usePopover({ anchorRef, placement: "up", onClose, onPlace, withinPane: true });
  const skillCount = skillGroups.reduce((n, g) => n + g.skills.length, 0);
  const active = Math.min(activeIndex, skillCount + commands.length - 1);
  const { list, hoverRow } = usePickerScroller(active, onHover);
  // Heads only once there are two kinds of row to tell apart: a list of commands alone reads as it did.
  const headed = skillCount > 0;
  let flat = -1;
  return (
    <Popover state={popover} enter={false} id="slash-list" className="mention-picker slash-picker" role="listbox"
      aria-label={!headed ? "Commands" : moreSkills > 0 ? `Skills and commands, ${moreSkills} more skills not shown; keep typing to narrow` : "Skills and commands"}
      style={{ maxHeight: pickerMaxHeight(popover.room) }}>
      <div ref={list} className="mention-list" role="presentation">
        {skillGroups.map((g) => (
          <div key={g.key} role="group" aria-label={g.label} className="slash-skill-group">
            <div className="list-head mention-head" aria-hidden="true">{g.label}</div>
            {g.skills.map((s) => {
              flat += 1;
              const i = flat;
              return (
                <ListRow key={s.id} id={slashSkillOptionId(s.id)} role="option" tabIndex={-1}
                  className="mention-row slash-row slash-skill-row" data-off={s.enabled ? undefined : ""}
                  aria-selected={i === active} active={i === active}
                  aria-label={`${s.id}, skill${s.enabled ? "" : ", off in this space; choosing it turns it on"}. ${s.description}`}
                  onMouseMove={hoverRow(i)}
                  onMouseDown={(e) => e.preventDefault() /* the textarea keeps focus; the caret must not move */}
                  onClick={() => onPickSkill?.(s)}>
                  <span className="mention-row-mark"><Icon name="sparkles" size={14} /></span>
                  {/* The head already names the source, so the row drops the root's `claude.` prefix and
                      keeps the name; the token it inserts, and the row's accessible name, keep the id. */}
                  <span className="mention-row-id" data-id={s.id}>{s.id.includes(".") ? s.id.slice(s.id.indexOf(".") + 1) : s.id}</span>
                  <span className="mention-row-desc">{s.description}</span>
                  {!s.enabled && <span className="slash-skill-off" title="Off in this space. Choosing it turns it on.">Off</span>}
                </ListRow>
              );
            })}
          </div>
        ))}
        {moreSkills > 0 && (
          // Not an option, so kept out of the listbox's tree; it tells a sighted reader why the skills stop.
          // It closes the skills rather than the list, so the commands below are never pushed past it.
          <p className="slash-skill-more" aria-hidden="true">{moreSkills === 1 ? "1 more skill." : `${moreSkills} more skills.`} Keep typing to narrow the list.</p>
        )}
        {commands.length > 0 && (
          <div role={headed ? "group" : "presentation"} aria-label={headed ? "Commands" : undefined}>
            {headed && <div className="list-head mention-head" aria-hidden="true">Commands</div>}
            {commands.map((c, i) => (
              <ListRow key={c.id} id={`slash-${c.id}`} role="option" tabIndex={-1}
                className="mention-row slash-row" aria-selected={skillCount + i === active} active={skillCount + i === active}
                onMouseMove={hoverRow(skillCount + i)}
                onMouseDown={(e) => e.preventDefault() /* the textarea keeps focus; the caret must not move */}
                onClick={() => onPick(c)}>
                <span className="mention-row-mark"><Icon name={c.icon} size={14} /></span>
                <span className="mention-row-id">/{c.id}</span>
                <span className="mention-row-desc">{c.hint}</span>
              </ListRow>
            ))}
          </div>
        )}
      </div>
    </Popover>
  );
}
