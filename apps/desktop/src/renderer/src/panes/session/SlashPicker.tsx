import { Icon } from "@realm/ui";
import { Fragment, type RefObject } from "react";
import { ListRow } from "../../components/ListRow";
import { Popover, usePopover } from "../../components/Popover";
import { pickerMaxHeight, usePickerScroller } from "./MentionPicker";
import { slashRowOpens, slashSkillSourceLabel, type SlashMenu, type SlashRow } from "./slash-menu";

export { slashSkillOptionId } from "./slash-menu";

/** A skill's name as a row shows it: the head already names the source, so the root's `claude.`
 *  prefix goes; the token a pick inserts, and the row's accessible name, keep the id. */
const skillName = (id: string): string => (id.includes(".") ? id.slice(id.indexOf(".") + 1) : id);

/**
 * The prompter's `/` popover — the same surface, keys and anchoring as the `@`-mention picker,
 * because to the person typing they are one gesture with two sigils. What it lists is laid out by
 * `buildSlashMenu` (slash-menu.ts), which Terminal view prints from too.
 *
 * Focus never moves in here for the same reason it never moves into the mention picker: the user is
 * mid-word in the textarea, so ↑↓/→/←/Enter/Tab/Esc arrive through the Composer's own keydown handler
 * and this surface only draws the state. ONE index runs across every section, in the order drawn. A
 * mouse pick goes through `onMouseDown` preventDefault so the textarea keeps focus and the caret does
 * not jump.
 */
export function SlashPicker({ menu, activeIndex, anchorRef, onPick, onHover, onClose, onEscape, onPlace }: {
  menu: SlashMenu;
  activeIndex: number;
  anchorRef: RefObject<HTMLElement | null>;
  /** The row at this index was chosen, by the pointer. */
  onPick: (index: number) => void;
  onHover: (index: number) => void;
  /** Outside pointerdown / Escape (via the popover hook) — the Composer records the dismissal. */
  onClose: () => void;
  /** Escape: true when it stepped back out of a level, which keeps the list open. */
  onEscape?: () => boolean;
  onPlace?: (above: boolean) => void;
}) {
  // No entrance and no exit, matching the mention picker: this opens and closes between keystrokes,
  // and a ghost of it trailing the caret while the sentence carries on is noise rather than motion.
  const popover = usePopover({ anchorRef, placement: "up", onClose, onEscape, onPlace, withinPane: true });
  const active = Math.min(activeIndex, menu.rows.length - 1);
  const { list, hoverRow } = usePickerScroller(active, onHover);
  // The bare `/` menu is names alone, Claude Desktop's density; a list being searched keeps each
  // row's line, because that is what a typed word is matched against.
  const terse = menu.view === "root" && menu.sections.some((s) => s.key === "session" || s.key === "more");
  let flat = -1;
  const row = (r: SlashRow) => {
    flat += 1;
    const i = flat;
    const lit = i === active;
    const common = {
      id: r.dom, role: "option", tabIndex: -1, "aria-selected": lit, active: lit,
      onMouseMove: hoverRow(i),
      onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() /* the textarea keeps focus; the caret must not move */,
      onClick: () => onPick(i),
    } as const;
    const chevron = slashRowOpens(r) && <Icon name="chevronRight" size={12} className="slash-row-chevron" />;
    switch (r.kind) {
      case "skill": {
        const s = r.skill;
        const source = slashSkillSourceLabel(s);
        return (
          <ListRow key={r.dom} {...common} className="mention-row slash-row slash-skill-row" data-off={s.enabled ? undefined : ""}
            title={`${s.description} (${source})`}
            aria-label={`${s.id}, skill${s.enabled ? "" : ", off in this space; choosing it turns it on"}. ${s.description}`}>
            <span className="mention-row-mark"><Icon name="sparkles" size={14} /></span>
            <span className="mention-row-id" data-id={s.id}>{skillName(s.id)}</span>
            {!terse && <span className="mention-row-desc">{s.description}</span>}
            {!s.enabled && <span className="slash-skill-off">Off</span>}
          </ListRow>
        );
      }
      case "command":
        return (
          <ListRow key={r.dom} {...common} className="mention-row slash-row">
            <span className="mention-row-mark"><Icon name={r.command.icon} size={14} /></span>
            <span className="mention-row-id">/{r.command.id}</span>
            <span className="mention-row-desc">{r.command.hint}</span>
          </ListRow>
        );
      case "view":
        return (
          <ListRow key={r.dom} {...common} className="mention-row slash-row slash-more-row" aria-haspopup="listbox">
            <span className="slash-row-label">{r.label}</span>
            {chevron}
          </ListRow>
        );
      case "control": {
        const c = r.control;
        return (
          <ListRow key={r.dom} {...common} className="mention-row slash-row slash-control-row" title={c.title} data-no-agent={c.noAgent}
            aria-label={c.value ? `${c.label}, ${c.value}` : c.label} aria-haspopup={c.options ? "listbox" : c.opens ? "dialog" : undefined}>
            <span className="mention-row-mark"><Icon name={c.icon} size={14} /></span>
            <span className="slash-row-label">{c.label}</span>
            {c.value && <span className="slash-row-value">{c.value}</span>}
            {chevron}
          </ListRow>
        );
      }
      case "option": {
        const o = r.option;
        return (
          <ListRow key={r.dom} {...common} className="mention-row slash-row slash-option-row" title={o.title} data-no-agent={o.noAgent}
            aria-label={o.checked ? `${o.label}, in force` : o.label}>
            <span className="mention-row-mark">{o.icon && <Icon name={o.icon} size={14} />}</span>
            <span className="slash-row-label">{o.label}</span>
            {o.checked && <Icon name="check" size={14} className="slash-row-check" />}
          </ListRow>
        );
      }
      case "back":
        return (
          <ListRow key={r.dom} {...common} className="mention-row slash-row slash-back-row" aria-label={`Back from ${r.label}`}>
            <span className="mention-row-mark"><Icon name="chevronLeft" size={14} /></span>
            <span className="slash-row-label">{r.label}</span>
          </ListRow>
        );
    }
  };
  return (
    <Popover state={popover} enter={false} id="slash-list" className="mention-picker slash-picker" role="listbox"
      data-view={menu.view} data-terse={terse || undefined} aria-label={menu.label} style={{ maxHeight: pickerMaxHeight(popover.room) }}>
      <div ref={list} className="mention-list" role="presentation">
        {menu.sections.map((s, n) => (
          <Fragment key={s.key}>
            <div role={s.label ? "group" : "presentation"} aria-label={s.label ?? undefined}
              className={`slash-section${s.key.startsWith("skills") ? " slash-skill-group" : ""}`} data-key={s.key}
              data-rule={n > 0 && (s.key === "session" || s.key === "more" || s.key === "options") ? "" : undefined}>
              {s.label && <div className="list-head mention-head" aria-hidden="true">{s.label}</div>}
              {s.rows.map(row)}
            </div>
            {menu.more > 0 && s.key.startsWith("skills") && !menu.sections[n + 1]?.key.startsWith("skills") && (
              // Not an option, so kept out of the listbox's tree; it tells a sighted reader why the skills
              // stop. It closes the skills rather than the list, so the commands below are never pushed past it.
              <p className="slash-skill-more" aria-hidden="true">{menu.more === 1 ? "1 more skill." : `${menu.more} more skills.`} Keep typing to narrow the list.</p>
            )}
          </Fragment>
        ))}
      </div>
    </Popover>
  );
}
