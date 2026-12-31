import { useCallback, useState, type MouseEvent } from "react";
import { findLeafOfItem, type Item } from "@realm/contracts";
import { useApp } from "../../state/store";
import { Menu, type MenuItem } from "../Menu";
import { plainRow, useSessionActionRows } from "../session-actions";

export type ItemMenuState = { item: Item; x: number; y: number } | null;

/** Right-click menu shared by pinned tiles and list rows: Pin/Unpin, Archive/Unarchive (sessions only),
 *  Rename (inline, via `onRename`), Open here (move the pane into the focused one, offered only while
 *  it is open somewhere else),
 *  Focus/Unfocus (fill the window with this pane, offered only while it is open), Move to space…
 *  (sessions only), Close
 *  (layout-only, offered only while the item is open), Delete (destructive, always offered).
 *  Peek (sessions only, W11b): the session as a transient tab beside the one in focus — offered only
 *  where a row click would not already show it, and only while a session is on screen to be beside. */
export function useItemContextMenu(onRename: (item: Item) => void, opts: {
  /** Told after a write that may change what the sidebar lists — pin, archive, delete, move — so a
   *  list drawn from another space's items (`allItems`) can read them again. */
  onChanged?: () => void;
} = {}) {
  const [menu, setMenu] = useState<ItemMenuState>(null);
  // Two-step destructive confirm (U-H2): the first Delete click arms this in place; only the second
  // click, within the same open menu, deletes. Opening or closing the menu disarms.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // "Move to space…" swaps the menu's own item list in place, the same trick — no submenu primitive
  // exists on `Menu`, so a second render of the SAME menu is the picker.
  const [movingToSpace, setMovingToSpace] = useState(false);
  const onContextMenu = useCallback((item: Item) => (e: MouseEvent) => {
    e.preventDefault(); setConfirmingDelete(false); setMovingToSpace(false);
    setMenu({ item, x: e.clientX, y: e.clientY });
  }, []);
  const close = useCallback(() => { setMenu(null); setConfirmingDelete(false); setMovingToSpace(false); }, []);
  /* Everything the menu reads from the store is read by the open menu, not by the row: every row in
     the sidebar holds this hook, and a row subscribed to `sessions` and `layout` for a menu nobody
     had opened drew again on every event any session wrote. */
  const element = menu ? (
    <ItemContextMenuBody menu={menu} close={close} onRename={onRename} onChanged={opts.onChanged}
      confirmingDelete={confirmingDelete} setConfirmingDelete={setConfirmingDelete}
      movingToSpace={movingToSpace} setMovingToSpace={setMovingToSpace} />
  ) : null;
  return { onContextMenu, element };
}

function ItemContextMenuBody({ menu, close, onRename, onChanged, confirmingDelete, setConfirmingDelete, movingToSpace, setMovingToSpace }: {
  menu: NonNullable<ItemMenuState>; close: () => void; onRename: (item: Item) => void; onChanged?: () => void;
  confirmingDelete: boolean; setConfirmingDelete: (v: boolean) => void; movingToSpace: boolean; setMovingToSpace: (v: boolean) => void;
}) {
  // ...unless the user has turned the asking off, when the first click is the only one.
  const confirmDelete = useApp((s) => s.confirmDelete);
  const updateItem = useApp((s) => s.updateItem);
  const closeFromLayout = useApp((s) => s.closeFromLayout);
  const deleteItem = useApp((s) => s.deleteItem);
  const moveSessionToSpace = useApp((s) => s.moveSessionToSpace);
  const layout = useApp((s) => s.layout);
  const zoomedLeafId = useApp((s) => s.view?.zoomedLeafId ?? null);
  const focusPaneFull = useApp((s) => s.focusPaneFull);
  const unfocusPane = useApp((s) => s.unfocusPane);
  const spaces = useApp((s) => s.spaces);
  const activeSpaceId = useApp((s) => s.activeSpaceId);
  const openCheckpoints = useApp((s) => s.openCheckpoints);
  const openItem = useApp((s) => s.openItem);
  const focusedLeafId = useApp((s) => s.focusedLeafId);
  const peekSession = useApp((s) => s.peekSession);
  // Read at render, like the rest of this menu's offers: a menu opened with no session on screen has
  // nowhere for a peek to go, so it does not offer one.
  const peekOwner = useApp((s) => s.peekOwner());
  const run = useApp((s) => s.run);
  /** A write, then the word to whoever lists it. */
  const write = (fn: () => Promise<unknown>) => run(async () => { await fn(); onChanged?.(); });
  // A session's own checkpoints (W4), scoped to the session rather than to the whole checkout: the
  // diff pane's History shows every turn in the environment, this shows the ones this session took.
  const session = useApp((s) => (menu.item.kind === "session" ? s.sessions[menu.item.refId] : undefined));
  // A session that has already run moves too: the server carries its checkout across, so the cwd its
  // transcript describes is unchanged. What the client can see of that — `lastEventSeq` — only decides
  // the WORDING, not whether the entry is offered.
  const hasRun = session !== undefined && session.lastEventSeq > 0;
  const destinations = spaces.filter((sp) => sp.id !== (session?.spaceId ?? activeSpaceId));
  // Whether this pane is on screen in the window's one view, and whether it is the focused one.
  const leafId = layout ? findLeafOfItem(layout, menu.item.id)?.id ?? null : null;
  const holder = leafId !== null;
  const isFocused = !!leafId && zoomedLeafId === leafId;
  // On screen in a pane that is not the focused one: the only case where "here" is not what a plain
  // row click already does — an unopened row opens into the focused pane anyway.
  const elsewhere = holder && leafId !== focusedLeafId;
  /* A session's own rows are the title menu's, drawn plain here: one path for both surfaces. */
  const shared = useSessionActionRows({ item: menu.item, rename: () => onRename(menu.item), confirmingDelete, setConfirmingDelete, onChanged });
  const isSession = menu.item.kind === "session";
  return (
    <Menu at={{ x: menu.x, y: menu.y }}
      label={movingToSpace ? `Move ${menu.item.title} to…` : `Actions for ${menu.item.title}`}
      onClose={close} items={
      movingToSpace
        ? (destinations.length > 0
            ? destinations.map((sp) => ({ label: sp.name, noAgent: "move to space", onSelect: () => write(() => moveSessionToSpace(session!.id, sp.id)) }))
            : [{ label: "No other spaces", disabled: true, onSelect: () => {} }])
        : [
            isSession ? plainRow(shared.pin) : { label: menu.item.pinned ? "Unpin" : "Pin", onSelect: () => write(() => updateItem({ id: menu.item.id, pinned: !menu.item.pinned })) },
            // Pin's opposite, and offered on the same terms the hover button is: sessions only
            // (ItemList explains why), whichever section the row was right-clicked in.
            ...(isSession ? [plainRow(shared.archive)] : []),
            isSession ? plainRow(shared.rename) : { label: "Rename", onSelect: () => onRename(menu.item) },
            ...(isSession ? [plainRow(shared.markUnread)] : []),
            // A plain row click goes TO the pane, which is right when you meant "take me there" and
            // wrong when you meant "put it in front of me". Naming the focused leaf is what turns
            // openItem's homing into a move.
            ...(elsewhere
              ? [{ label: "Open here", title: "Move this pane into the focused one",
                   onSelect: () => run(() => openItem(menu.item.id, focusedLeafId)) }]
              : []),
            // Not open anywhere in this space: a look at it beside the session in focus, without
            // opening it into the layout. Open, a row click already shows it.
            ...(menu.item.kind === "session" && !holder && !menu.item.archived && peekOwner
              ? [{ label: "Peek", title: "Look at it beside this session, without opening it",
                   onSelect: () => run(async () => { await peekSession(menu.item.refId, menu.item.spaceId); }) }]
              : []),
            // The focus gesture the pane bar also carries — offered here because the sidebar row is
            // where you are when you decide a pane deserves the whole space.
            ...(leafId
              ? [isFocused
                  ? { label: "Unfocus", kbd: "⌘⇧F", onSelect: () => run(() => unfocusPane()) }
                  : { label: "Focus", kbd: "⌘⇧F", title: "Fill the window with this pane; the split keeps it", onSelect: () => run(() => focusPaneFull(leafId)) }]
              : []),
            // The title menu's row: the session in a window of its own, or back from one.
            ...(isSession ? [plainRow(shared.window)] : []),
            ...(session ? [{ label: "Checkpoints…", onSelect: () => run(() => openCheckpoints(session.environmentId, session.id)) }] : []),
            ...(session
              ? [{ label: "Move to space…", keepOpen: true,
                   title: hasRun ? "Takes its checkout along, so the transcript still names the tree it ran in"
                                 : "Rewires it to the destination's checkout, like a session created there",
                   onSelect: () => setMovingToSpace(true) }]
              : []),
            ...(isSession && shared.moveToSection ? [plainRow(shared.moveToSection)] : []),
            { kind: "separator" as const },
            ...(holder
              ? [{ label: "Close", onSelect: () => run(() => closeFromLayout(menu.item.id)) }]
              : []),
            isSession ? plainRow(shared.delete)
              : confirmingDelete
                ? { label: <strong>Really delete?</strong>, danger: true, onSelect: () => write(() => deleteItem(menu.item.id)) }
                : confirmDelete
                  ? { label: "Delete", danger: true, keepOpen: true, onSelect: () => setConfirmingDelete(true) }
                  : { label: "Delete", danger: true, onSelect: () => write(() => deleteItem(menu.item.id)) },
          ] satisfies MenuItem[]
    } />
  );
}

