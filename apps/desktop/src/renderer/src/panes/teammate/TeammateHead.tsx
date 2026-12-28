import { Icon, TeammateIcon } from "@realm/ui";
import type { Item, Teammate } from "@realm/contracts";
import { useApp } from "../../state/store";
import { teammateOfHome } from "../../state/teammates-slice";
import type { MenuItem } from "../../components/Menu";
import { STARTER_GROUPS, moveToGroup } from "./teammate-model";

/** The teammate a pane is the chat of: a `session` item whose session is a teammate's home. */
export function useTeammateOfItem(item: Item): Teammate | null {
  return useApp((s) => (item.kind === "session" ? teammateOfHome(s.teammates, item.refId, item.spaceId) : null));
}

/**
 * A teammate's chat is headed by the teammate, not by its session: the icon and the name, in the
 * place a session's space › title crumb stands. Its brief stays in Edit, not beside the name (12-05).
 * The name is the teammate's, so it is changed by Edit, never renamed in the bar.
 */
export function TeammateHead({ teammate: t }: { teammate: Teammate }) {
  return (
    <span className="tm-head">
      <TeammateIcon icon={t.icon} size={24} lead={t.lead} />
      <span className="tm-head-name">{t.name}</span>
    </span>
  );
}

/** A teammate's own rows — its sidebar row's menu and the top of its chat's: Edit, its computer,
 *  Move to group, Lead or not, Archive. Empty for no teammate, so a pane bar can call it for every pane. */
export function useTeammateMenu(t: Teammate | null): MenuItem[] {
  const openSheet = useApp((s) => s.openSheet);
  const setTeamLead = useApp((s) => s.setTeamLead);
  const archiveTeammate = useApp((s) => s.archiveTeammate);
  const showTeammateComputer = useApp((s) => s.showTeammateComputer);
  const reorderTeammates = useApp((s) => s.reorderTeammates);
  const team = useApp((s) => (t ? s.teammates[t.spaceId] : undefined));
  const run = useApp((s) => s.run);
  if (!t) return [];
  /* The team's own groups, then the starters it has not used. A pick is the drag's one write: the
     teammate goes last in that group. */
  const current = t.group ?? null;
  const used = [...new Set((team ?? []).flatMap((m) => (m.group ? [m.group] : [])))];
  const moveTo = (group: string | null) => {
    if (group === current || !team) return;
    run(() => reorderTeammates({ spaceId: t.spaceId, order: moveToGroup(team, t.id, group) }));
  };
  const groupRow = (group: string | null): MenuItem => ({ label: group ?? "No group", checked: group === current, onSelect: () => moveTo(group) });
  return [
    { label: "Edit…", icon: <Icon name="edit" size={14} />, onSelect: () => openSheet({ kind: "teammate", spaceId: t.spaceId, id: t.id }) },
    { label: "Computer", icon: <Icon name="computer" size={14} />, detail: "What it is doing on this Mac, and what it finished", onSelect: () => run(() => showTeammateComputer(t.id)) },
    { kind: "submenu", label: "Move to group", icon: <Icon name="team" size={14} />,
      items: [groupRow(null), ...used.map(groupRow), ...STARTER_GROUPS.filter((g) => !used.includes(g)).map(groupRow)] },
    t.lead
      ? { label: "Not the Lead", icon: <Icon name="star" size={14} />, noAgent: "team lead", onSelect: () => run(() => setTeamLead(t.spaceId, null)) }
      : { label: "Make Lead", icon: <Icon name="star" size={14} />, noAgent: "team lead", onSelect: () => run(() => setTeamLead(t.spaceId, t.id)) },
    { kind: "separator" },
    { label: "Archive", icon: <Icon name="archive" size={14} />, title: "Leaves the Team list; its sessions stay", noAgent: "teammate archive", onSelect: () => run(() => archiveTeammate(t)) },
  ];
}
