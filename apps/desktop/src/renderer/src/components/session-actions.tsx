import { Icon } from "@realm/ui";
import type { Item } from "@realm/contracts";
import { useApp } from "../state/store";
import { isUnread } from "../state/attention";
import type { MenuItem } from "./Menu";

/**
 * What can be done to a session, as menu rows: the session title's menu and the sidebar row's
 * right-click both draw them from here, so the two can never do Pin, Archive or Delete two ways.
 * Each row is built by one hook; a surface picks the rows it shows and the order is the title menu's.
 */
export type SessionActionsInput = {
  item: Item;
  /** How this surface starts the inline rename: the bar's own input, or the sidebar row's. */
  rename: () => void;
  /** The two-step delete's first click, held by the surface, since it rebuilds its rows in place. */
  confirmingDelete: boolean;
  setConfirmingDelete: (v: boolean) => void;
  /** Told after a write that may change what a list shows (pin, archive, delete). */
  onChanged?: () => void;
  /** A peek is for reading and answering its cards: what would change the session waits for Open. */
  peek?: boolean;
};

export type SessionActionRows = {
  pin: MenuItem; rename: MenuItem; markUnread: MenuItem; archive: MenuItem; delete: MenuItem;
};

const PEEK_REASON = "Open the session to change it; a peek is for reading";

export function useSessionActionRows(input: SessionActionsInput): SessionActionRows {
  const { item, rename, confirmingDelete, setConfirmingDelete, onChanged, peek = false } = input;
  const confirmDelete = useApp((s) => s.confirmDelete);
  const updateItem = useApp((s) => s.updateItem);
  const archiveItem = useApp((s) => s.archiveItem);
  const deleteItem = useApp((s) => s.deleteItem);
  const run = useApp((s) => s.run);
  const markSessionUnread = useApp((s) => s.markSessionUnread);
  const markSessionRead = useApp((s) => s.markSessionRead);
  const session = useApp((s) => (item.kind === "session" ? s.allSessions[item.refId] ?? s.sessions[item.refId] : undefined));
  const write = (fn: () => Promise<unknown>) => run(async () => { await fn(); onChanged?.(); });
  const off = peek ? { disabled: true, title: PEEK_REASON } : {};

  const pin: MenuItem = {
    label: item.pinned ? "Unpin" : "Pin", letter: "P",
    icon: <Icon name={item.pinned ? "unpin" : "pin"} size={16} />, ...off,
    onSelect: () => write(() => updateItem({ id: item.id, pinned: !item.pinned })),
  };
  const renameRow: MenuItem = { label: "Rename", letter: "R", icon: <Icon name="edit" size={16} />, ...off, onSelect: rename };
  const archive: MenuItem = {
    label: item.archived ? "Unarchive" : "Archive", letter: "A",
    icon: <Icon name={item.archived ? "unarchive" : "archive"} size={16} />,
    title: peek ? PEEK_REASON : item.archived ? "Put it back in the space list" : "Close the pane and shelve the row; nothing is deleted",
    disabled: peek || undefined,
    onSelect: () => write(() => archiveItem(item.id, !item.archived)),
  };
  /* Unread is a mark on the session, so it is read off the session row the sidebar draws its dot from. A
     session with under two events has nothing to be behind, and the row says so rather than going. */
  const unread = session !== undefined && isUnread(session);
  const tooShort = session === undefined || (!unread && session.lastEventSeq < 2);
  const markUnread: MenuItem = unread
    ? { label: "Mark as read", letter: "U", icon: <Icon name="check" size={16} />, ...off, title: peek ? PEEK_REASON : "Clear the dot: this session's news counts as read",
        onSelect: () => run(() => markSessionRead(item.refId)) }
    : { label: "Mark as unread", letter: "U", icon: <Icon name="mail" size={16} />,
        title: peek ? PEEK_REASON : tooShort ? "Nothing to come back to yet: the session has said less than two things" : "Show the dot again until you leave this session and come back",
        disabled: peek || tooShort || undefined, onSelect: () => run(() => markSessionUnread(item.refId)) };
  /* Two steps unless the person turned the asking off: the first press arms the row in place. */
  const trash = <Icon name="trash" size={16} />;
  const del: MenuItem = peek
    ? { label: "Delete", icon: trash, danger: true, ...off, onSelect: () => {} }
    : confirmingDelete
      ? { label: <strong>Really delete?</strong>, icon: trash, danger: true, onSelect: () => write(() => deleteItem(item.id)) }
      : confirmDelete
        ? { label: "Delete", icon: trash, danger: true, keepOpen: true, onSelect: () => setConfirmingDelete(true) }
        : { label: "Delete", icon: trash, danger: true, onSelect: () => write(() => deleteItem(item.id)) };
  return { pin, rename: renameRow, markUnread, archive, delete: del };
}

/** The title menu's rows in the reference's order and groups. A group whose rows are not built yet
 *  is left out with its divider, so no menu starts or ends on a rule. */
export function titleMenuItems(rows: SessionActionRows): MenuItem[] {
  const groups: MenuItem[][] = [
    [rows.pin, rows.rename],
    [rows.markUnread],
    [rows.archive, rows.delete],
  ];
  return groups.filter((g) => g.length > 0).flatMap((g, i) => (i === 0 ? g : [{ kind: "separator" as const }, ...g]));
}

/** The same row for a menu drawn without glyphs or letters (the sidebar's right-click). */
export function plainRow(row: MenuItem): MenuItem {
  if (row.kind === "separator" || row.kind === "header") return row;
  if (row.kind === "submenu") return { ...row, icon: undefined };
  return { ...row, icon: undefined, letter: undefined };
}
