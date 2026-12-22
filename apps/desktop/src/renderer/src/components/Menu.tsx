import { Icon, type IconName } from "@realm/ui";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useDissolve } from "./ScrollFades";
import { ListRow } from "./ListRow";
import { Popover, usePopover } from "./Popover";
import { currentZoom } from "../theme/zoom";
import { acceleratorFor, menuLabelText, nativeMenuPoint, rasteriseIcon } from "./native-menu";

export type MenuItem =
  | { kind?: "item"; label: ReactNode; onSelect: () => void; disabled?: boolean; title?: string; checked?: boolean; checkIcon?: IconName; danger?: boolean;
      /** A glyph before the label. Drawn in a fixed slot that EVERY item in the menu reserves as soon
       *  as one item asks for it, so labels stay on one left edge — a menu where three rows start at
       *  x and one starts at x+20 reads as a mistake rather than as emphasis. */
      icon?: ReactNode;
      /** Right-aligned shortcut hint, e.g. "⌘W". Purely visual — the binding lives in the keymap (keys/). */
      kbd?: string;
      /** A quiet line after the label saying what the row does — "Attach files to this message". The
       *  in-app menu draws it as the row's description; an OS menu row has no second voice, so there it
       *  rides the row's tooltip instead. */
      detail?: string;
      /** Selecting keeps the menu open (two-step confirms rebuild their items in place). */
      keepOpen?: boolean;
      /** A row no agent may press, named as `app_act`'s refusal names it (`data-no-agent`): one that
       *  starts something only the person may start. Drawn in the app only — an OS menu row is out of
       *  an agent's reach already. */
      noAgent?: string }
  /** A row that opens more rows beside it — "Group sessions by › Project". `value` is the choice in
   *  force, quiet at the row's end, so the menu says it without being opened further. */
  | { kind: "submenu"; label: string; items: MenuItem[]; icon?: ReactNode; value?: string; disabled?: boolean }
  | { kind: "separator" }
  /** A section's name, over the rows that follow it up to the next one — "Add", "Mode". */
  | { kind: "header"; label: string };

type MenuRow = Extract<MenuItem, { onSelect: () => void }>;
type SubmenuRow = Extract<MenuItem, { kind: "submenu" }>;
/** What the last menu was opened with. A menu a press opened lights no row until the pointer moves or
 *  a key is pressed: its first row still takes the focus for the arrows, but lit, it was a second
 *  highlight beside the row under a pointer that had not moved. One the keyboard opened lights its
 *  first row at once. */
let openedBy: "pointer" | "key" = "key";
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => { openedBy = "pointer"; }, true);
  document.addEventListener("keydown", () => { openedBy = "key"; }, true);
}

const isRow = (it: MenuItem | undefined): it is MenuRow => it !== undefined && it.kind !== "separator" && it.kind !== "header" && it.kind !== "submenu";
const isSubmenu = (it: MenuItem | undefined): it is SubmenuRow => it?.kind === "submenu";

/** The row an OS menu answered with: its id is the path of indices down to it, "3" or "0.1". */
function rowAt(items: MenuItem[], path: string): MenuItem | undefined {
  const [head, ...rest] = path.split(".");
  const it = items[Number(head)];
  return rest.length > 0 && isSubmenu(it) ? rowAt(it.items, rest.join(".")) : it;
}

/** Small popup menu, rendered in a portal with fixed positioning so no ancestor overflow can clip
 *  it. Anchor it to a control via `anchorRef` (opens below, flips above near the bottom edge — or
 *  `placement="up"` to open above, flipping below near the top edge; the prompter's chip menus) or
 *  place it at a point via `at` (context menus). Closes on outside pointerdown, Escape, or select.
 *
 *  Keyboard-first (U-M10/A-H3): the first enabled item is focused on open; ArrowUp/Down cycle with
 *  wrap, Home/End jump, Enter/Space select. Focus returns to where it was on close — the element
 *  focused at mount (normally the trigger), or `returnFocusRef` when the caller knows better.
 *  Items with a `checked` boolean render as menuitemcheckbox with aria-checked and a check icon. */
type MenuProps = {
  items: MenuItem[]; onClose: () => void;
  at?: { x: number; y: number }; anchorRef?: RefObject<HTMLElement | null>;
  returnFocusRef?: RefObject<HTMLElement | null>;
  align?: "left" | "right"; placement?: "down" | "up"; label?: string;
  /**
   * Draw this menu in the app even where an OS menu is on offer.
   *
   * For a menu whose rows explain themselves — a section head, and a line after each label saying
   * what it does — which is the one thing an OS menu cannot carry: its rows have no second voice. The
   * prompter's "+" is that menu. What the OS menu would have given is kept: the arrows, Home/End,
   * Return, Escape and focus going home, and placement clear of a browser pane's native view (the
   * popover hook's), since a page composites over anything the window draws.
   */
  inApp?: boolean;
  /** A class for the drawn surface, for the one menu that needs a width of its own. */
  className?: string;
};

/** In the app, an OS menu; where there is no bridge to one (jsdom, a browser, a live script that set
 *  REALM_HTML_MENUS), the menu draws itself. Decided once per menu, by what the window offers — or by
 *  the caller, with `inApp`. */
export function Menu(props: MenuProps) {
  return window.realm?.popupMenu && !window.realm.htmlMenus && !props.inApp ? <NativeMenu {...props} /> : <HtmlMenu {...props} />;
}

/**
 * The menu as an OS menu (main/native-menu.ts). Everything a Mac menu is comes with it — the system's
 * material, type-to-select, opening over a browser pane's native view — and nothing about the rows
 * changes for the callers: the same items, the same `onSelect`, the same `keepOpen`.
 *
 * The rows are rendered, hidden, inside the app's own tree and READ from there, rather than flattened
 * from the item objects. A label is a React node that may need the app's context to render, and the
 * icons are components; the DOM they produce is the one thing both kinds have in common.
 *
 * `keepOpen` is a two-step confirm or a view change that rebuilds the items in place. An OS menu
 * cannot change under the pointer, so the pick closes it, the caller rebuilds, and it opens again at
 * the same anchor — `round` is what says "again".
 */
function NativeMenu({ items, onClose, at, anchorRef, returnFocusRef, align = "left" }: MenuProps) {
  const rowsRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [round, setRound] = useState(0);

  useEffect(() => {
    let live = true;
    let showing = false;
    // Deferred a task so StrictMode's mount-unmount-mount cancels the first open before it reaches
    // main: two OS menus for one click is not something a cleanup can take back.
    const timer = setTimeout(async () => {
      const current = itemsRef.current;
      const describe = (list: MenuItem[], prefix: string): Promise<NativeMenuItem[]> => Promise.all(list.map(async (it, i): Promise<NativeMenuItem> => {
        if (it.kind === "separator") return { separator: true };
        // A section head is a line of information: drawn, never chosen (main/native-menu.ts).
        if (it.kind === "header") return { label: it.label, enabled: false };
        // Its path as its id: the OS answers with the id of the row chosen (main/native-menu.ts).
        const id = prefix + String(i);
        const row = rowsRef.current?.querySelector(`[data-path="${id}"]`);
        const picture = row?.querySelector<HTMLImageElement>(":scope > [data-icon] img[data-app-icon]");
        const svg = row?.querySelector<SVGSVGElement>(":scope > [data-icon] svg");
        const icon = picture?.src ?? (svg ? await rasteriseIcon(svg).catch(() => undefined) : undefined);
        const label = row?.querySelector(":scope > [data-label]") ? menuLabelText(row.querySelector(":scope > [data-label]")!) : "";
        const drawn = { ...(icon ? { icon } : {}), ...(picture ? { iconColor: true } : {}) };
        // An OS menu row has no quiet end of its own, so the choice in force rides its name.
        if (isSubmenu(it)) {
          return { label: it.value ? `${label} · ${it.value}` : label, enabled: !it.disabled, submenu: await describe(it.items, `${id}.`), ...drawn };
        }
        const accelerator = it.kbd ? acceleratorFor(it.kbd) : undefined;
        return {
          id, label,
          enabled: !it.disabled,
          ...(it.checked !== undefined ? { checked: it.checked } : {}),
          ...(it.title || it.detail ? { toolTip: it.title ?? it.detail } : {}),
          ...(accelerator ? { accelerator } : {}),
          ...drawn,
        };
      }));
      const spec = await describe(current, "");
      if (!live) return;
      const anchor = anchorRef?.current?.getBoundingClientRect();
      const point = at ?? (anchor ? nativeMenuPoint(anchor, align, spec, currentZoom()) : { x: 0, y: 0 });
      showing = true;
      const picked = await window.realm.popupMenu!(spec, point);
      showing = false;
      if (!live) return;
      const it = picked === null ? undefined : rowAt(current, picked);
      if (isRow(it)) {
        it.onSelect();
        if (it.keepOpen) { setRound((r) => r + 1); return; }
      }
      returnFocusRef?.current?.focus();
      onCloseRef.current();
    }, 0);
    return () => {
      live = false;
      clearTimeout(timer);
      if (showing) void window.realm.closeMenu?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one OS menu per round; items are read live
  }, [round]);

  // Portalled like the drawn menu, so the hidden rows never land inside a button or a list that
  // could not hold them; a portal still carries the app's context to the labels.
  const hidden = (list: MenuItem[], prefix: string): ReactNode => list.map((it, i) => !isRow(it) && !isSubmenu(it)
    ? null
    : (
      <div key={i} data-path={prefix + String(i)}>
        <span data-icon="">{it.icon}</span><span data-label="">{it.label}</span>
        {isSubmenu(it) && hidden(it.items, `${prefix}${i}.`)}
      </div>
    ));
  return createPortal(
    <div ref={rowsRef} hidden aria-hidden="true" data-native-menu="">{hidden(items, "")}</div>,
    document.body,
  );
}

/** `byKey`: the keyboard opened it, so the keyboard goes into it. */
type OpenSubmenu = { index: number; at: { x: number; y: number }; byKey: boolean };

function HtmlMenu({ items, onClose, at, anchorRef, returnFocusRef, align = "left", placement = "down", label, className, submenu = false, focusOnOpen = true }: MenuProps & {
  /** Opened from a row of another menu: ArrowLeft goes back to it. */
  submenu?: boolean;
  /** Take the keyboard on opening. A submenu the pointer opened leaves it on the row it opened from. */
  focusOnOpen?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const popover = usePopover({ anchorRef, at, align, placement, onClose, returnFocusRef, exit: true });
  const { ref, pos, close, room } = popover;
  /* As tall as the roomier side of its control, as the model picker is, not the stylesheet's 60vh,
     which scrolled Appearance's Import menu, "Describe a theme…" under the dissolve, in a window with
     room for every row. The rows give way only where neither side holds the menu. */
  const cap = room ? Math.max(room.above, room.below) : undefined;
  /* The rows scroll inside the surface, and run out into its edges rather than being cut by them.
     A menu taller than the window above the prompter is the "+" menu with a space's connectors in it. */
  useDissolve(list);

  // Focus-in on open — once the menu has been PLACED. Until then it is `visibility: hidden`, and a
  // hidden element takes no focus: a focus at mount silently stayed on the trigger, so the arrows
  // went nowhere (jsdom, which focuses anything, never noticed). The hook already captured the
  // restore target at mount, so the roving focus this moves in never becomes what focus returns to.
  const focusedIn = useRef(false);
  const [resting, setResting] = useState(() => openedBy === "pointer");
  useLayoutEffect(() => {
    if (!pos || focusedIn.current) return;
    focusedIn.current = true;
    if (focusOnOpen) focusItem(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on the first placement
  }, [pos]);

  const [sub, setSub] = useState<OpenSubmenu | null>(null);
  const subAnchor = useRef<HTMLButtonElement | null>(null);
  /** Where the keyboard goes when the submenu closes: its own row, the row the pointer moved on to,
   *  or, after a pick in it, wherever this menu hands the keyboard back. */
  const subReturn = useRef<HTMLElement | null>(null);
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  /* Beside this menu, its first row level with the row that opened it, as an OS submenu stands. */
  const openSubmenu = (index: number, row: HTMLButtonElement, byKey: boolean) => {
    const surface = ref.current;
    if (!surface) return;
    const edge = surface.getBoundingClientRect().right;
    const pad = parseFloat(getComputedStyle(surface).paddingTop) || 0;
    subAnchor.current = row;
    subReturn.current = row;
    setSub({ index, at: { x: edge + 4, y: row.getBoundingClientRect().top - pad }, byKey });
  };
  const closeSubmenu = (next: HTMLElement) => {
    if (!sub) return;
    subReturn.current = next;
    setSub(null);
  };

  const buttons = () =>
    Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);

  /** Focus the enabled item at index `i`, wrapping both ways (disabled items never match the selector). */
  const focusItem = (i: number) => {
    const bs = buttons(); if (bs.length === 0) return;
    const b = bs[((i % bs.length) + bs.length) % bs.length];
    b?.focus();
    // The arrows leaving a row with its submenu open take the submenu away.
    if (b) closeSubmenu(b);
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    setResting(false);
    const bs = buttons(); if (bs.length === 0) return;
    const cur = bs.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") { e.preventDefault(); focusItem(cur + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusItem(cur - 1); }
    else if (e.key === "Home") { e.preventDefault(); focusItem(0); }
    else if (e.key === "End") { e.preventDefault(); focusItem(bs.length - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bs[cur]?.click(); }
    else if (e.key === "ArrowRight" && bs[cur]?.dataset.submenu !== undefined) { e.preventDefault(); openSubmenu(Number(bs[cur]!.dataset.submenu), bs[cur]!, true); }
    else if (e.key === "ArrowLeft" && submenu) { e.preventDefault(); close(); }
  };

  /** Whether ANY item carries a glyph. One reserved slot for the whole menu, or none — see `icon`. */
  const anyIcon = items.some((it) => (isRow(it) || isSubmenu(it)) && it.icon !== undefined);
  const row = (it: MenuItem, i: number) => isSubmenu(it)
    ? (
      <ListRow as="button" key={i} role="menuitem" aria-haspopup="menu" aria-expanded={sub?.index === i}
        active={sub?.index === i} disabled={it.disabled} data-submenu={i}
        onPointerMove={(e) => {
          if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true });
          if (sub?.index !== i) openSubmenu(i, e.currentTarget, false);
        }}
        onClick={(e) => openSubmenu(i, e.currentTarget, openedBy === "key")}>
        {anyIcon && <span className="menu-icon" aria-hidden="true">{it.icon}</span>}
        <span className="menu-label">{it.label}</span>
        {it.value && <span className="menu-value">{it.value}</span>}
        <Icon name="chevronRight" size={14} className="menu-chevron" />
      </ListRow>
    )
    : !isRow(it)
    ? <div key={i} className="menu-sep" role="separator" />
    : (
      /* The pointer moves the one highlight the keyboard moves, as an OS menu's does: two lit rows —
         one under the pointer, one where the arrows left off — would be two answers to "which one". */
      <ListRow as="button" key={i} role={it.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
        disabled={it.disabled} title={it.title} aria-checked={it.checked !== undefined ? it.checked : undefined}
        aria-describedby={it.detail ? `${id}-d${i}` : undefined}
        className={(it.checked ? "checked" : "") + (it.danger ? " danger" : "")} data-no-agent={it.noAgent}
        onPointerMove={(e) => {
          if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true });
          closeSubmenu(e.currentTarget);
        }}
        onClick={() => { it.onSelect(); if (!it.keepOpen) close(); }}>
        {anyIcon && <span className="menu-icon" aria-hidden="true">{it.icon}</span>}
        <span className="menu-label">{it.label}</span>
        {/* The description, not part of the name: a row is still found by what it is called. */}
        {it.detail && <span id={`${id}-d${i}`} className="menu-detail" aria-hidden="true">{it.detail}</span>}
        {it.kbd && <kbd className="menu-kbd">{it.kbd}</kbd>}
        {it.checked && <Icon name={it.checkIcon ?? "check"} size={it.checkIcon ? 16 : 14} className="menu-check" />}
      </ListRow>
    );
  /* A head opens a section, and its rows are a group named for it. Rows before the first head (every
     menu that has none) are drawn as they always were. */
  const sections: { head: string | null; rows: [MenuItem, number][] }[] = [{ head: null, rows: [] }];
  items.forEach((it, i) => {
    if (it.kind === "header") sections.push({ head: it.label, rows: [] });
    else sections[sections.length - 1]!.rows.push([it, i]);
  });
  /* A menu has no entrance: it opens whole, as NSMenu does, and leaves on the popover's fade. Leaving,
     it is `inert`, so the app behind it behaves as though the menu had already gone. */
  const opened = sub ? items[sub.index] : undefined;
  /* A pick in the submenu is this menu's pick: both go, and the keyboard goes back where this menu
     would have sent it. */
  const subItems = isSubmenu(opened) ? opened.items.map((it): MenuItem => !isRow(it) || it.keepOpen ? it : {
    ...it, keepOpen: true,
    onSelect: () => { it.onSelect(); subReturn.current = returnFocusRef?.current ?? opener.current; setSub(null); close(); },
  }) : [];
  return (
    <>
    <Popover state={popover} enter={false} role="menu" aria-label={label} className={`menu${className ? ` ${className}` : ""}`}
      style={{ maxHeight: cap }} onKeyDown={onKeyDown}
      data-resting={resting || undefined} onPointerMove={resting ? () => setResting(false) : undefined}>
      <div ref={list} className="menu-list" role="presentation">
        {sections.map((sec, si) => sec.head === null
          ? sec.rows.map(([it, i]) => row(it, i))
          : (
            <div key={`s${si}`} role="group" aria-label={sec.head} className="menu-section">
              <div className="list-head menu-head" aria-hidden="true">{sec.head}</div>
              {sec.rows.map(([it, i]) => row(it, i))}
            </div>
          ))}
      </div>
    </Popover>
    {/* Beside the menu rather than inside it, so its keys are its own and never this menu's too. */}
    {sub && isSubmenu(opened) && (
      <HtmlMenu items={subItems} at={sub.at} anchorRef={subAnchor} returnFocusRef={subReturn} label={opened.label}
        onClose={() => setSub(null)} submenu focusOnOpen={sub.byKey} />
    )}
    </>
  );
}
