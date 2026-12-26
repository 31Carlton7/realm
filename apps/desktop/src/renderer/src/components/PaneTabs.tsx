import { Icon } from "@realm/ui";
import { Fragment, useContext, useRef, useState, type DragEvent } from "react";
import type { Item } from "@realm/contracts";
import { useApp } from "../state/store";
import { getBrowserBridges } from "../panes/browser/browser-client";
import { incognitoTabTip, useIncognitoTabs } from "../panes/browser/incognito";
import { usePageSounds } from "./audio-state";
import { useBrowserTabStates } from "./browser-tab-state";
import { REALM_ITEM_TYPE } from "./drag-types";
import { Menu, type MenuItem } from "./Menu";
import { useNewTabItems } from "./new-tab-items";
import { DELETES_ON_CLOSE, PAGE_KINDS, closeTab } from "./pane-close";
import { ItemIcon } from "./PageIcon";
import { terminalTitle, useTerminalPrograms } from "./ProgramMark";
import { ShellGlyph } from "./ShellGlyph";
import { Spinner } from "./Spinner";
import { ScrollFadesX } from "./ScrollFades";
import { OwnerCueContext } from "./owner-cue";
import { tabsToClose, useActiveTabInView, usePinsCrowd, useStripOverflows, useWheelScrollsSideways } from "./tab-strip";
import { ShowAllTabs } from "./ShowAllTabs";
import { usePrReadings } from "../panes/code-review/pr-live";
import { prKeyOfItem, prTabTitle } from "../panes/pull-request/pr-item";

/**
 * The side panel's tab strip, in its bar where a single pane's title goes.
 *
 * In the bar rather than a row above it: the pane under it brings chrome of its own (a browser's
 * address bar, a session's composer), and a strip stacked over a bar over a toolbar is three rows of
 * chrome before the page. The strip is the title — each tab names its item, the one showing is lit.
 *
 * Each tab is draggable like a sidebar row. Dropped on another tab it lands beside it, on the side of
 * the tab the pointer was on, and belongs to that tab's session from then on; dropped on a pane edge
 * it leaves the strip as a pane of its own (`openItemAt`), which is the one way something an agent
 * opened becomes part of the user's own arrangement.
 *
 * The strip holds the tabs of every session on screen, a run per session in the order its pane is
 * read (contracts/view.ts). While several share it, it says whose each tab is three quiet ways and no
 * loud one: a hairline between one session's run and the next, the session's name in each tab's
 * tooltip, and — while the pointer is on a tab — a mark on that session's pane (`OwnerCueContext`).
 * One session's strip wears none of it: there is nothing to tell apart.
 *
 * The close on a tab is the pane bar's own last control, with its own rule: a session or a diff
 * leaves the layout and stays in the space, while a browser, terminal or documents pane is deleted —
 * two-step where there is something under it, as the bar's is. It is an X either way, as a browser's
 * tabs are (the owner, 12-04); the tooltip and the accessible name say which of the two it does.
 *
 * A right-click on a tab is the tab's menu: Duplicate and Mute for a page (the one kind a second copy
 * means something for: a session is on screen once, and a second terminal, diff or documents tab would
 * be a second view of the same thing), then Pin or Unpin, Close others, Close to the right and Close.
 * Close others and Close to the right leave pinned tabs alone, as a browser's do.
 *
 * A pinned tab stands before the scroller, past a hairline, so it stays put while the rest scroll and
 * is never under the dissolve. It keeps its glyph and the start of its name: kinds here share glyphs
 * (every terminal, every documents tab), so a glyph alone could not tell two pins apart. Pins are the
 * window view's (`pinnedTabs`), saved with the strip's tabs, and leave with their tab.
 *
 * A page making sound wears a speaker left of its close, as a browser's tabs do, and a click on it
 * mutes the tab; a muted tab keeps the speaker, struck through, until it is unmuted, so a page that
 * went quiet because of it says why.
 *
 * A tab dragged along the strip opens its place as it goes: the tabs it passes slide aside, as
 * Chrome's do, and the dragged tab's slot travels with them. Where it lands is read from where the
 * tabs stood when the drag began, so a tab sliding out from under the pointer never changes the
 * answer. A row from elsewhere dropped on the strip still marks the side of the tab it will land by.
 *
 * A tab that arrives after the strip is drawn settles in; the ones there at mount do not.
 *
 * The "+" after the last tab is where a person adds one, for the session the keyboard is working for
 * — the pane it is in, or the session whose tab it is in: a blank tab, or the same tab with the panel
 * filling the host ("full view", which is pane focus) — and, under them, every tool that session can
 * open beside it (`SIDE_TOOLS`), which is where the session's bar used to keep them. A menu rather than
 * a row of buttons, because the strip is the bar's data of unbounded length and every control beside
 * it would come out of its width. The menu is the shared one, so it goes round a browser view rather
 * than under it (no-overlay.ts).
 *
 * Choosing a tab shows it without taking the keyboard from the prompter that has it (the pane host
 * leaves the focus where it is for a press in the bar, and the tab hands the caret back); a click
 * into the tab's own content is what moves it.
 *
 * A browser's tab wears its page's own icon once the page has offered one, as a browser's tabs do, and
 * the kind's glyph until then. A terminal's tab wears what it is running — an agent's tile, a tool's
 * glyph — and says it before the title: "claude · realm".
 *
 * A peek's tab says what it is twice over, in the shape and the words: an eye where the kind's glyph
 * goes and its title in italic, because it is the one tab here that will not be here tomorrow — and
 * it does not drag, since an edge would make it part of an arrangement it was never written into.
 *
 * The tabs share the strip evenly, as Safari's do (the owner, 12-25): each as wide as the one cap both
 * strips share while there is room, all narrowing together as more open, down to the minimum. The
 * stylesheet does it, so a tab follows a resize with no script. Past the minimum the strip scrolls
 * sideways, dissolving at whichever end has more of it past the edge, and Show all tabs comes in at
 * its end: every tab in a list, to show or close one. The "+" and the bar's own buttons are outside
 * the scroller, so they stay crisp beside it.
 */
export function PaneTabs({ leafId, tabs, activeId, owners, onRename }: {
  leafId: string;
  tabs: Item[];
  activeId: string;
  /** Whose each tab is, while several sessions' tabs share the strip; absent while one does. */
  owners?: Record<string, string>;
  /** Double-click on the tab showing: rename it, as a click on a single pane's title does. */
  onRename: () => void;
}) {
  const openItem = useApp((s) => s.openItem);
  const closeFromLayout = useApp((s) => s.closeFromLayout);
  const prReading = usePrReadings();
  const deleteItem = useApp((s) => s.deleteItem);
  const moveTab = useApp((s) => s.moveTab);
  const confirmDelete = useApp((s) => s.confirmDelete);
  const activeAgents = tabs.find((t) => t.id === activeId && t.kind === "agents");
  const { served, items: newTabItems } = useNewTabItems(activeAgents?.refId);
  const items = useApp((s) => s.items);
  const ownerTitle = (id: string) => items.find((i) => i.id === id)?.title ?? "";
  const pins = useApp((s) => s.view?.pinnedTabs);
  const pinTab = useApp((s) => s.pinTab);
  const pinnedIds = new Set(pins ?? []);
  const pinned = (pins ?? []).flatMap((id) => tabs.filter((t) => t.id === id));
  const loose = tabs.filter((t) => !pinnedIds.has(t.id));
  /** The tabs as the strip draws them, pinned first: the order Close to the right reads. */
  const shown = [...pinned, ...loose];
  const cue = useContext(OwnerCueContext);
  const peekId = useApp((s) => s.peek?.item.id ?? null);
  const run = useApp((s) => s.run);
  const programOf = useTerminalPrograms(tabs.some((t) => t.kind === "terminal"));
  const openLinkInBrowser = useApp((s) => s.openLinkInBrowser);
  const pages = useBrowserTabStates(tabs.some((t) => t.kind === "browser"));
  const incognito = useIncognitoTabs(tabs.filter((t) => t.kind === "browser").map((t) => t.refId));
  const sounds = usePageSounds();
  const setMuted = (t: Item, muted: boolean) => run(() => getBrowserBridges().host.setMuted(t.refId, muted));
  const [arming, setArming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; at: { x: number; y: number } } | null>(null);
  /** The tab menu's close row waiting on its second click: Close, Close others or Close to the right. */
  const [menuArmed, setMenuArmed] = useState<"close" | "others" | "right" | null>(null);
  /* A tab of this strip being dragged: where every tab stood when it began, and the slot it would
     land in now (an index among the other tabs). */
  const [drag, setDrag] = useState<{ id: string; slots: { id: string; left: number; width: number }[]; scroll: number; to: number | null } | null>(null);
  /* The tabs on screen at mount, and every one seen since. A tab not among them is new: it is marked
     once and keeps the mark, so a render mid-entrance cannot cut the entrance short. */
  const seen = useRef<Set<string> | null>(null);
  const entering = useRef(new Set<string>());
  seen.current ??= new Set(tabs.map((t) => t.id));
  for (const t of tabs) if (!seen.current.has(t.id)) { seen.current.add(t.id); entering.current.add(t.id); }
  /** The tab a drag is over, and which side of it the dragged tab would land on. */
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  /** What had the keyboard when a tab was pressed — the prompter it goes back to once the tab shows. */
  const caret = useRef<HTMLElement | null>(null);
  /** Where the keyboard goes when a tab's menu closes; unset for a menu the keyboard opened, which
   *  hands it back to the tab. */
  const menuBack = useRef<HTMLElement | null>(null);
  const [adding, setAdding] = useState(false);
  const addBtn = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  // Chosen from the sidebar, or opened by an agent past the strip's end.
  useActiveTabInView(strip, activeId, ".pane-tab[data-active]");
  useWheelScrollsSideways(strip);
  /* The pinned tabs take their share of the strip at most (`--tab-pins-share`) and scroll past it,
     keeping their glyphs alone once their names would crowd the rest: the "+" and a tab that scrolls
     are always in reach. */
  const bar = useRef<HTMLDivElement>(null);
  const pinGroup = useRef<HTMLDivElement>(null);
  const pinsCrowd = usePinsCrowd(bar, pinned.length);
  useActiveTabInView(pinGroup, activeId, ".pane-tab[data-active]");
  useWheelScrollsSideways(pinGroup, pinned.length > 0);
  /* Past their minimum width the tabs scroll, and Show all tabs comes in at the strip's end. */
  const overflowing = useStripOverflows([pinGroup, strip], `${pinned.map((t) => t.id).join()}|${loose.map((t) => t.id).join()}`);
  const ids = tabs.map((t) => t.id);
  /** The tabs in the scroller, which is where a drag along the strip reorders. */
  const looseIds = loose.map((t) => t.id);
  /** A close that ends something under the tab asks first, when that is the person's setting. */
  const asksFirst = (t: Item) => confirmDelete && DELETES_ON_CLOSE.has(t.kind) && !PAGE_KINDS.has(t.kind);
  const carriesItem = (e: DragEvent) => Array.from(e.dataTransfer.types).includes(REALM_ITEM_TYPE);
  const gap = () => parseFloat(getComputedStyle(strip.current!).columnGap) || 0;
  const beginDrag = (id: string) => {
    const el = strip.current;
    if (!el) return;
    const slots = [...el.querySelectorAll<HTMLElement>(":scope > .pane-tab")].map((tab) => {
      const r = tab.getBoundingClientRect();
      return { id: tab.dataset.id!, left: r.left, width: r.width };
    });
    setDrag({ id, slots, scroll: el.scrollLeft, to: null });
  };
  /* The tab under the pointer as the strip stood at the drag's start, and which side of it. */
  const slotAt = (clientX: number) => {
    if (!drag || !strip.current) return null;
    const x = clientX + strip.current.scrollLeft - drag.scroll;
    const hit = drag.slots.find((s) => x < s.left + s.width) ?? drag.slots[drag.slots.length - 1];
    return hit ? { id: hit.id, after: x > hit.left + hit.width / 2 } : null;
  };
  /* Where a drag along the scroller lands: `to` among the scroller's tabs, which is what slides them
     aside, and `at` among all the strip's tabs, which is what the move is written as. */
  const landing = (clientX: number) => {
    const hit = slotAt(clientX);
    if (!hit || !drag) return null;
    const rest = looseIds.filter((x) => x !== drag.id);
    const to = hit.id === drag.id ? looseIds.indexOf(drag.id) : rest.indexOf(hit.id) + (hit.after ? 1 : 0);
    const all = ids.filter((x) => x !== drag.id);
    const at = hit.id === drag.id ? ids.indexOf(drag.id) : all.indexOf(hit.id) + (hit.after ? 1 : 0);
    return { to, at, owner: owners?.[hit.id] };
  };
  /* How far each tab slides while a drag holds a slot open: one dragged tab's width either way for
     the tabs it passed, and the dragged tab across all of them. */
  const shiftOf = (id: string): number => {
    if (!drag || drag.to === null) return 0;
    const from = looseIds.indexOf(drag.id), to = drag.to, g = gap();
    const width = (x: string) => drag.slots.find((s) => s.id === x)?.width ?? 0;
    if (id === drag.id) {
      const passed = from < to ? looseIds.slice(from + 1, to + 1) : looseIds.slice(to, from);
      return (from < to ? 1 : -1) * passed.reduce((sum, x) => sum + width(x) + g, 0);
    }
    const i = looseIds.indexOf(id);
    if (from < to && i > from && i <= to) return -(width(drag.id) + g);
    if (from > to && i >= to && i < from) return width(drag.id) + g;
    return 0;
  };
  const menuTab = menu ? tabs.find((t) => t.id === menu.id) : undefined;
  const isPinned = (t: Item) => pinnedIds.has(t.id);
  const others = menuTab ? tabsToClose(shown, menuTab, "others", isPinned) : [];
  const right = menuTab ? tabsToClose(shown, menuTab, "right", isPinned) : [];
  const othersAsk = others.some(asksFirst);
  const rightAsk = right.some(asksFirst);
  const closeShown = () => { if (menuTab) run(() => closeTab(menuTab, { deleteItem, closeFromLayout })); };
  /* The tab right-clicked comes to the front first when the one in front is among those going, as the
     Documents row does: closing them one by one would hand the front to each closed tab's neighbour. */
  const closeAll = (list: Item[]) => run(async () => {
    if (menuTab && list.some((t) => t.id === activeId)) await openItem(menuTab.id, leafId);
    for (const t of list) await closeTab(t, { deleteItem, closeFromLayout });
  });
  const closeMany = (which: "others" | "right", list: Item[], asks: boolean, label: string): MenuItem[] => list.length === 0 ? [] : [menuArmed === which
    ? { label: <strong>{which === "others" ? `Really close ${list.length === 1 ? "the other tab" : `${list.length} other tabs`}?`
        : `Really close ${list.length === 1 ? "the tab" : `${list.length} tabs`} to the right?`}</strong>, icon: <Icon name="close" size={14} />, danger: true, onSelect: () => closeAll(list) }
    : { label, icon: <Icon name="close" size={14} />, keepOpen: asks, onSelect: () => (asks ? setMenuArmed(which) : closeAll(list)) }];
  /** A tab's name as the strip says it, and the list after it. */
  const titleOf = (t: Item): string => {
    const incognitoName = t.kind === "browser" ? incognito.get(t.refId) : undefined;
    return t.kind === "terminal" ? terminalTitle(t.title, programOf(t.refId))
      : incognitoName !== undefined ? incognitoName
      : t.kind === "agents" && t.title === "Agents" ? "Sub-agents" : t.kind === "pull-request" ? prTabTitle(t) : t.title;
  };
  /** A tab's glyph: a page loading spins, a peek is an eye, and a page shows its own icon once it has one. */
  const glyphOf = (t: Item) => t.kind === "browser" && pages[t.refId]?.loading === true ? <Spinner size={14} />
    : t.id === peekId ? <Icon name="peek" size={14} /> : t.kind === "agents" ? <Icon name="team" size={14} />
    : t.kind === "browser" && incognito.get(t.refId) !== undefined ? <Icon name="incognito" size={14} />
    : <ItemIcon item={t} size={14} fallback={t.kind === "browser" ? "globe2" : undefined} />;
  const closeLabelOf = (t: Item) => DELETES_ON_CLOSE.has(t.kind) && t.kind !== "agents" ? `Delete ${t.title}` : `Close ${titleOf(t)}`;
  const renderTab = (t: Item, i: number, list: Item[], pin: boolean) => {
    const active = t.id === activeId;
    const peek = t.id === peekId;
    const incognitoName = t.kind === "browser" ? incognito.get(t.refId) : undefined;
    const isIncognito = incognitoName !== undefined;
    const title = titleOf(t);
    // A pull request's tab is its number; its title, as GitHub last said it, is the tooltip.
    const prTip = t.kind === "pull-request" ? prReading(prKeyOfItem(t) ?? "")?.title ?? t.title : undefined;
    const tip = isIncognito ? incognitoTabTip(title) : prTip ?? title;
    const owner = owners?.[t.id];
    // The run's first tab after another session's: the hairline between them.
    const runStart = !!owners && i > 0 && owners[list[i - 1]!.id] !== owner;
    const whose = owner ? ownerTitle(owner) : "";
    const deletes = DELETES_ON_CLOSE.has(t.kind);
    const subagents = t.kind === "agents";
    const sound = t.kind === "browser" ? sounds.get(t.refId) : undefined;
    const shift = shiftOf(t.id);
    const close = () => {
      if (asksFirst(t) && arming !== t.id) { setArming(t.id); return; }
      if (deletes) setArming(null);
      run(() => closeTab(t, { deleteItem, closeFromLayout }));
    };
    /* Where a drop on this tab lands: before it, or after it when the pointer is on its far half
       — the only way to reach the end of a run that another session's run follows. */
    const sideOf = (e: DragEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      return r.width > 0 && e.clientX > r.left + r.width / 2;
    };
    return (
      <Fragment key={t.id}>
      {runStart && <span className="pane-tab-run" aria-hidden="true" />}
      <div className="pane-tab" data-id={t.id} data-active={active || undefined} data-peek={peek || undefined} data-pinned={pin || undefined}
        data-enter={entering.current.has(t.id) || undefined}
        data-dragging={drag?.id === t.id || undefined}
        data-sound={sound && (sound.audible || sound.muted) ? "" : undefined}
        style={shift ? { transform: `translateX(${shift}px)` } : undefined}
        data-over={over?.id === t.id ? (over.after ? "after" : "before") : undefined}
        onPointerEnter={() => cue(owner ?? null)}
        onContextMenu={(e) => {
          e.preventDefault();
          // A menu the pointer opened hands the keyboard back to the field that had it before the
          // press, as a tab's click does, or to nothing: given to the tab's label, an Escape out of
          // the menu ringed the tab (the owner's shot, 12-25).
          const back = caret.current;
          caret.current = null;
          menuBack.current = !back ? null : back.matches("textarea, input, [contenteditable='true']") ? back : document.body;
          setMenuArmed(null);
          setMenu({ id: t.id, at: { x: e.clientX, y: e.clientY } });
        }}
        onDragOver={(e) => { if (!drag && carriesItem(e)) { e.preventDefault(); e.stopPropagation(); setOver({ id: t.id, after: sideOf(e) }); } }}
        onDragLeave={() => setOver((o) => (o?.id === t.id ? null : o))}
        onDrop={(e) => {
          if (drag || !carriesItem(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(null);
          const id = e.dataTransfer.getData(REALM_ITEM_TYPE);
          if (!id || id === t.id) return;
          // Its place among the OTHER tabs, beside this one; and it is this tab's session's now.
          const rest = ids.filter((x) => x !== id);
          const at = rest.indexOf(t.id) + (sideOf(e) ? 1 : 0);
          // A tab of this strip moves; anything else — a sidebar row, a pane of the split —
          // joins it, and lands where it was dropped.
          if (ids.includes(id)) run(() => moveTab(leafId, id, at, owner));
          else run(async () => { await openItem(id, leafId); await moveTab(leafId, id, at, owner); });
        }}>
        <button type="button" role="tab" className="pane-tab-label" aria-selected={active}
          aria-label={peek ? `Peek: ${t.title}` : undefined}
          title={peek ? `${t.title} — a peek, not kept in the view` : whose ? `${tip} — ${whose}` : isIncognito || prTip ? tip : undefined}
          data-tip={peek || whose || isIncognito || prTip ? undefined : "clipped"}
          draggable={!peek} onDragStart={peek ? undefined : (e) => { e.dataTransfer.setData(REALM_ITEM_TYPE, t.id); e.dataTransfer.effectAllowed = "move"; if (!pin) beginDrag(t.id); }}
          onDragEnd={() => setDrag(null)}
          onPointerDown={() => { caret.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
          onClick={() => {
            // The caret goes back where it was: choosing a tab is looking at it, not typing in it.
            const back = caret.current;
            caret.current = null;
            if (back && back !== document.body && back.matches("textarea, input, [contenteditable='true']")) back.focus({ preventScroll: true });
            if (!active) run(() => openItem(t.id, leafId));
          }}
          onDoubleClick={active && !peek && !isIncognito ? onRename : undefined}>
          {glyphOf(t)}
          <span className="pane-tab-title" data-tip-text>{title}</span>
        </button>
        {sound && (sound.audible || sound.muted) && (
          <button type="button" className="pane-tab-sound" aria-label={sound.muted ? `Unmute ${title}` : `Mute ${title}`}
            title={sound.muted ? "Unmute tab" : "Mute tab"} onClick={() => setMuted(t, !sound.muted)}>
            <Icon name={sound.muted ? "volumeOff" : "volumeOn"} size={14} />
          </button>
        )}
        {arming === t.id ? (
          <button type="button" className="icon-btn danger pane-tab-confirm" aria-label={`Really delete ${t.title}?`}
            title="Click again to delete" autoFocus onBlur={() => setArming(null)} onClick={close}>Delete?</button>
        ) : (
          <button type="button" className="pane-tab-close" aria-label={closeLabelOf(t)}
            title={subagents ? "Close tab" : deletes ? "Delete — removes it from the space, not just this tab" : "Close tab (keep in space)"}
            onClick={close}><ShellGlyph name="close" size={12} /></button>
        )}
      </div>
      </Fragment>
    );
  };
  return (
    <div className="pane-strip" ref={bar} data-pins-crowd={pinsCrowd || undefined}>
      <ScrollFadesX scroller={strip} />
      <ScrollFadesX scroller={pinGroup} />
      {pinned.length > 0 && (
        <>
          <div className="pane-tabs-pinned" role="tablist" aria-label="Pinned tabs" ref={pinGroup}>
            {pinned.map((t, i) => renderTab(t, i, pinned, true))}
          </div>
          <span className="pane-tabs-divider" aria-hidden="true" />
        </>
      )}
      <div className="pane-tabs" role="tablist" aria-label="Tabs" ref={strip} onPointerLeave={() => cue(null)}
        data-reordering={drag?.to != null || undefined}
        onDragOver={(e) => {
          if (!drag) return;
          e.preventDefault();
          const to = landing(e.clientX)?.to ?? null;
          if (to !== drag.to) setDrag({ ...drag, to });
        }}
        onDragLeave={(e) => {
          if (drag && !(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDrag({ ...drag, to: null });
        }}
        onDrop={(e) => {
          if (!drag) return;
          e.preventDefault();
          e.stopPropagation();
          const land = landing(e.clientX);
          const id = drag.id;
          setDrag(null);
          if (land) run(() => moveTab(leafId, id, land.at, land.owner));
        }}>
        {loose.map((t, i) => renderTab(t, i, loose, false))}
      </div>
      <button ref={addBtn} type="button" className="icon-btn pane-tabs-add" aria-label="New tab"
        title={served ? "New tab — a page, or one of this session's tools" : "New tab"}
        aria-haspopup="menu" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>
        {activeAgents ? <Icon name="add" size={16} /> : <ShellGlyph name="add" size={16} />}
      </button>
      <ShowAllTabs shown={overflowing} activeId={activeId}
        tabs={shown.map((t) => ({ id: t.id, title: titleOf(t), icon: glyphOf(t), closeLabel: closeLabelOf(t), asks: asksFirst(t),
          sound: t.kind === "browser" ? sounds.get(t.refId) : undefined }))}
        onShow={(id) => { if (id !== activeId) run(() => openItem(id, leafId)); }}
        onClose={(id) => { const t = tabs.find((x) => x.id === id); if (t) run(() => closeTab(t, { deleteItem, closeFromLayout })); }} />
      {adding && (
        <Menu anchorRef={addBtn} label="New tab" onClose={() => setAdding(false)} items={newTabItems} />
      )}
      {menu && menuTab && (
        <Menu at={menu.at} label={`Tab ${menuTab.title}`} returnFocusRef={menuBack} onClose={() => { setMenu(null); setMenuArmed(null); }} items={[
          ...(menuTab.kind === "browser" && pages[menuTab.refId]?.url ? [{
            label: "Duplicate", icon: <Icon name="copy" size={14} />, onSelect: () => run(() => openLinkInBrowser(pages[menuTab.refId]!.url)),
          }, ...(sounds.get(menuTab.refId)?.muted
            ? [{ label: "Unmute tab", icon: <Icon name="volumeOn" size={14} />, onSelect: () => setMuted(menuTab, false) }]
            : [{ label: "Mute tab", icon: <Icon name="volumeOff" size={14} />, onSelect: () => setMuted(menuTab, true) }]),
          { kind: "separator" as const }] : []),
          // A peek is a look, not a tab of anyone's, so there is nothing to keep.
          ...(menuTab.id === peekId ? [] : [pinnedIds.has(menuTab.id)
            ? { label: "Unpin", icon: <Icon name="unpin" size={14} />, onSelect: () => run(() => pinTab(menuTab.id, false)) }
            : { label: "Pin", icon: <Icon name="pin" size={14} />, onSelect: () => run(() => pinTab(menuTab.id, true)) },
          { kind: "separator" as const }]),
          ...closeMany("others", others, othersAsk, "Close others"),
          ...closeMany("right", right, rightAsk, "Close to the right"),
          menuArmed === "close"
            ? { label: <strong>{`Really delete ${menuTab.title}?`}</strong>, icon: <Icon name="close" size={14} />, danger: true, onSelect: closeShown }
            : { label: "Close", icon: <Icon name="close" size={14} />, keepOpen: asksFirst(menuTab), onSelect: () => (asksFirst(menuTab) ? setMenuArmed("close") : closeShown()) },
        ]} />
      )}
    </div>
  );
}
