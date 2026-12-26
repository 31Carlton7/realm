import { Icon } from "@realm/ui";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ListRow } from "./ListRow";
import { Popover, usePopover } from "./Popover";
import { useDissolve } from "./ScrollFades";
import { ShellGlyph } from "./ShellGlyph";

/** One tab of a strip as its list draws it. */
export type ListedTab = {
  id: string;
  title: string;
  /** The tab's own glyph or page icon, as the strip draws it. */
  icon: ReactNode;
  /** A page that is playing, or muted. */
  sound?: { audible: boolean; muted: boolean };
  /** The close's name, as the tab's own × says it: "Delete …" where the close deletes. */
  closeLabel: string;
  /** The close asks first, as the tab's own does where something lives under it. */
  asks?: boolean;
};

/** The row the arrows move to: one step, wrapping at either end as a menu's rows do. */
export const stepRow = (at: number, by: 1 | -1, count: number): number => (count === 0 ? -1 : (at + by + count) % count);

/**
 * Show all tabs, at a strip's end once its tabs are at their minimum width and the strip scrolls: a
 * list of every tab in the strip's order, pinned first, on the menus' surface. A row shows its tab and
 * puts the list away; its × closes the tab and leaves the list up. The arrows move, Return shows,
 * Escape puts it away (the popover's own, which hears it first). One component for both strips, the
 * side panel's and the Documents row.
 *
 * `shown` is the strip's overflow. The button stays while its list is up, so closing tabs from the
 * list until the strip fits again does not pull the list out from under the pointer.
 */
export function ShowAllTabs({ shown, tabs, activeId, onShow, onClose }: {
  shown: boolean;
  tabs: ListedTab[];
  activeId: string | null;
  onShow: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  /** The field that had the keyboard when the button was pressed, which it goes back to: choosing a
   *  tab is looking at it, as a click on the tab is. */
  const caret = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  if (!shown && !open) return null;
  return (
    <>
      <button ref={button} type="button" className="icon-btn tabs-show-all" aria-label="Show all tabs" title="Show all tabs"
        aria-haspopup="listbox" aria-expanded={open}
        onPointerDown={() => {
          const el = document.activeElement;
          caret.current = el instanceof HTMLElement && el.matches("textarea, input, [contenteditable='true']") ? el : null;
        }}
        onClick={() => setOpen((v) => !v)}>
        <Icon name="chevronDown" size={16} />
      </button>
      {open && (
        <TabList anchorRef={button} returnTo={caret.current ? caret : button} tabs={tabs} activeId={activeId}
          onShow={onShow} onClose={onClose} onDone={() => { setOpen(false); caret.current = null; }} />
      )}
    </>
  );
}

function TabList({ anchorRef, returnTo, tabs, activeId, onShow, onClose, onDone }: {
  anchorRef: RefObject<HTMLElement | null>;
  returnTo: RefObject<HTMLElement | null>;
  tabs: ListedTab[];
  activeId: string | null;
  onShow: (id: string) => void;
  onClose: (id: string) => void;
  onDone: () => void;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const popover = usePopover({ anchorRef, align: "right", onClose: onDone, returnFocusRef: returnTo });
  const { pos, close } = popover;
  useDissolve(list);
  const [at, setAt] = useState(() => Math.max(0, tabs.findIndex((t) => t.id === activeId)));
  /** The row whose close is waiting on its second click. */
  const [arming, setArming] = useState<string | null>(null);
  const row = Math.min(at, tabs.length - 1);

  useLayoutEffect(() => { if (tabs.length === 0) close(); }, [tabs.length, close]);
  // The keys are the list's once it is placed: a box hidden for its first measure cannot take focus.
  useLayoutEffect(() => { if (pos) list.current?.focus({ preventScroll: true }); }, [!!pos]);
  useLayoutEffect(() => {
    list.current?.querySelector(`[data-index="${row}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [row]);

  const show = (tab: ListedTab) => { onShow(tab.id); close(); };
  const shut = (tab: ListedTab) => {
    if (tab.asks && arming !== tab.id) { setArming(tab.id); return; }
    setArming(null);
    onClose(tab.id);
  };
  const onKey = (e: KeyboardEvent) => {
    const go = (to: number) => { e.preventDefault(); setAt(to); };
    if (e.key === "ArrowDown") go(stepRow(row, 1, tabs.length));
    else if (e.key === "ArrowUp") go(stepRow(row, -1, tabs.length));
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(tabs.length - 1);
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const tab = tabs[row];
      if (tab) show(tab);
    }
  };
  return (
    <Popover state={popover} enter={false} role="dialog" aria-label="All tabs" className="menu tabs-list" onKeyDown={onKey}>
      <div ref={list} className="menu-list" role="listbox" aria-label="Tabs" tabIndex={0}
        aria-activedescendant={row >= 0 ? `${id}-${row}` : undefined}>
        {tabs.map((t, i) => (
          <ListRow key={t.id} id={`${id}-${i}`} role="option" aria-selected={t.id === activeId} data-index={i} active={i === row}
            className="tabs-list-row" onMouseMove={() => { if (i !== row) setAt(i); }} onMouseDown={(e) => e.preventDefault()}
            onClick={() => show(t)}>
            <span className="tabs-list-icon" aria-hidden="true">{t.icon}</span>
            <span className="tabs-list-title">{t.title}</span>
            {t.sound && (t.sound.audible || t.sound.muted) && (
              <span className="tabs-list-sound" role="img" aria-label={t.sound.muted ? "Muted" : "Playing sound"}>
                <Icon name={t.sound.muted ? "volumeOff" : "volumeOn"} size={14} />
              </span>
            )}
            {t.id === activeId && <Icon name="check" size={14} className="menu-check" />}
            {arming === t.id ? (
              <button type="button" tabIndex={-1} className="icon-btn danger tabs-list-confirm" aria-label={`Really delete ${t.title}?`}
                title="Click again to delete" onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => { e.stopPropagation(); shut(t); }}>Delete?</button>
            ) : (
              <button type="button" tabIndex={-1} className="tabs-list-close" aria-label={t.closeLabel} title={t.closeLabel}
                onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); shut(t); }}>
                <ShellGlyph name="close" size={12} />
              </button>
            )}
          </ListRow>
        ))}
      </div>
    </Popover>
  );
}
