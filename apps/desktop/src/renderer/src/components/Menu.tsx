import { Icon, type IconName } from "@realm/ui";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { useDissolve } from "./ScrollFades";
import { ListRow } from "./ListRow";
import { Popover, usePopover } from "./Popover";

export type MenuItem =
  | { kind?: "item"; label: ReactNode; onSelect: () => void; disabled?: boolean; title?: string; checked?: boolean; checkIcon?: IconName; danger?: boolean;
      /** A glyph before the label. Drawn in a fixed slot that EVERY item in the menu reserves as soon
       *  as one item asks for it, so labels stay on one left edge — a menu where three rows start at
       *  x and one starts at x+20 reads as a mistake rather than as emphasis. */
      icon?: ReactNode;
      /** Right-aligned shortcut hint, e.g. "⌘W". Purely visual — the binding lives in the keymap (keys/). */
      kbd?: string;
      /** A letter that runs this row while its menu has the keyboard ("P" for Pin), drawn where `kbd`
       *  is. In a menu with letters they win over type-select; a menu without any types to select. */
      letter?: string;
      /** A quiet line after the label saying what the row does — "Attach files to this message",
       *  drawn as the row's description. */
      detail?: string;
      /** Selecting keeps the menu open (two-step confirms rebuild their items in place). */
      keepOpen?: boolean;
      /** A row no agent may press, named as `app_act`'s refusal names it (`data-no-agent`): a grant, a
       *  deletion, a sign-out, a publish, anything only the person may press. */
      noAgent?: string }
  /** A row that opens more rows beside it — "Group sessions by › Project". `value` is the choice in
   *  force, quiet at the row's end, so the menu says it without being opened further. */
  | { kind: "submenu"; label: string; items: MenuItem[]; icon?: ReactNode; value?: string; disabled?: boolean }
  | { kind: "separator" }
  /** A section's name, over the rows that follow it up to the next one — "Add", "Mode". */
  | { kind: "header"; label: string }
  /** A name typed in place of the row that asked for it — "New section…". It takes the keyboard as it
   *  appears; Return gives the trimmed words to `onSubmit` and the menu goes, Escape gives the row back. */
  | { kind: "field"; label: string; placeholder?: string; maxLength?: number; onSubmit: (value: string) => void; onCancel: () => void };

type MenuRow = Extract<MenuItem, { onSelect: () => void }>;
type SubmenuRow = Extract<MenuItem, { kind: "submenu" }>;
type FieldRow = Extract<MenuItem, { kind: "field" }>;
/** What the last menu was opened with. A menu a press opened lights no row until the pointer moves or
 *  a key is pressed: its first row still takes the focus for the arrows, but lit, it was a second
 *  highlight beside the row under a pointer that had not moved. One the keyboard opened lights its
 *  first row at once. */
let openedBy: "pointer" | "key" = "key";
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => { openedBy = "pointer"; }, true);
  document.addEventListener("keydown", () => { openedBy = "key"; }, true);
}

const isRow = (it: MenuItem | undefined): it is MenuRow => it !== undefined && it.kind !== "separator" && it.kind !== "header" && it.kind !== "submenu" && it.kind !== "field";
const isField = (it: MenuItem | undefined): it is FieldRow => it?.kind === "field";
const isSubmenu = (it: MenuItem | undefined): it is SubmenuRow => it?.kind === "submenu";

/** What an agent's refusal calls this row, or nothing for a row an agent may press. A row drawn red
 *  (`danger`: a delete, a remove) is the person's whether or not it names itself. */
export function noAgentOf(it: MenuRow): string | undefined {
  return it.noAgent ?? (it.danger ? "destructive menu row" : undefined);
}

/** How long a pause ends a typed name, so the next letter starts a new one, as in a Mac menu. */
const TYPE_SELECT_MS = 1000;

/** Small popup menu, rendered in a portal with fixed positioning so no ancestor overflow can clip
 *  it. Anchor it to a control via `anchorRef` (opens below, flips above near the bottom edge — or
 *  `placement="up"` to open above, flipping below near the top edge; the prompter's chip menus) or
 *  place it at a point via `at` (context menus). Closes on outside pointerdown, Escape, or select.
 *
 *  Keyboard-first (U-M10/A-H3): the first enabled item is focused on open; ArrowUp/Down cycle with
 *  wrap, Home/End jump, Enter/Space select, and a letter goes to the next row that starts with it
 *  (letters typed in a run spell the start of one name). Focus returns to where it was on close —
 *  the element focused at mount (normally the trigger), or `returnFocusRef` when the caller knows
 *  better.
 *  Items with a `checked` boolean render as menuitemcheckbox with aria-checked and a check icon. */
type MenuProps = {
  items: MenuItem[]; onClose: () => void;
  at?: { x: number; y: number }; anchorRef?: RefObject<HTMLElement | null>;
  returnFocusRef?: RefObject<HTMLElement | null>;
  align?: "left" | "right"; placement?: "down" | "up"; label?: string;
  /** A class for the drawn surface, for the one menu that needs a width of its own. */
  className?: string;
};

/** Realm's own menu, drawn in the window: the one every caller gets. */
export function Menu(props: MenuProps) {
  return <HtmlMenu {...props} />;
}

/** `byKey`: the keyboard opened it, so the keyboard goes into it. `opening` counts the openings. */
type OpenSubmenu = { index: number; opening: number; beside: { left: number; right: number; top: number }; byKey: boolean };

function HtmlMenu({ items, onClose, at, anchorRef, returnFocusRef, align = "left", placement = "down", label, className, submenu, focusOnOpen = true }: MenuProps & {
  /** Opened from a row of another menu, beside it (the menu's edges and the row's top): ArrowLeft
   *  goes back to it. */
  submenu?: { left: number; right: number; top: number };
  /** Take the keyboard on opening. A submenu the pointer opened leaves it on the row it opened from. */
  focusOnOpen?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  /* Escape in a name field gives its row back and keeps the menu. */
  const onEscape = () => {
    const field = items.find(isField);
    if (!field || !(document.activeElement instanceof HTMLInputElement) || !ref.current?.contains(document.activeElement)) return false;
    field.onCancel();
    return true;
  };
  const popover = usePopover({ anchorRef, at, beside: submenu, align, placement, onClose, onEscape, returnFocusRef, exit: true });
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
  const openings = useRef(0);
  const subAnchor = useRef<HTMLButtonElement | null>(null);
  /** Where the keyboard goes when the submenu closes: its own row, the row the pointer moved on to,
   *  or, after a pick in it, wherever this menu hands the keyboard back. */
  const subReturn = useRef<HTMLElement | null>(null);
  const opener = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  /* Beside this menu, its first row level with the row that opened it, as an OS submenu stands. */
  const openSubmenu = (index: number, row: HTMLButtonElement, byKey: boolean) => {
    const surface = ref.current;
    if (!surface) return;
    const box = surface.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(surface).paddingTop) || 0;
    subAnchor.current = row;
    subReturn.current = row;
    setSub({ index, opening: ++openings.current, beside: { left: box.left, right: box.right, top: row.getBoundingClientRect().top - pad }, byKey });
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
  /** The name being typed, and when its last letter came. */
  const typed = useRef({ text: "", at: 0 });
  /** A letter typed goes to the next row whose name starts with it; letters in a run spell more of
   *  one name. Rows that are off are skipped, as `buttons` never holds them. */
  const typeSelect = (key: string, bs: HTMLButtonElement[], cur: number): void => {
    const now = Date.now();
    const text = (now - typed.current.at < TYPE_SELECT_MS ? typed.current.text : "") + key.toLowerCase();
    typed.current = { text, at: now };
    const name = (b: HTMLButtonElement) => (b.querySelector(".menu-label")?.textContent ?? "").trim().toLowerCase();
    // One letter moves on from the row it is on, so pressing it again steps through the rows it starts.
    const from = text.length === 1 ? cur + 1 : Math.max(cur, 0);
    for (let k = 0; k < bs.length; k++) {
      const b = bs[(from + k) % bs.length]!;
      if (name(b).startsWith(text)) { focusItem(bs.indexOf(b)); return; }
    }
  };
  /** The row a bare letter runs, or null when no row of this menu claims it. Off rows claim nothing. */
  const letterRow = (e: ReactKeyboardEvent): HTMLButtonElement | null => {
    if (e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return null;
    const key = e.key.toUpperCase();
    return buttons().find((b) => b.dataset.letter === key) ?? null;
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    setResting(false);
    // A name being typed keeps its letters, its arrows and its Return.
    if (e.target instanceof HTMLInputElement) return;
    const lettered = letterRow(e);
    if (lettered) { e.preventDefault(); lettered.click(); return; }
    // Out of a submenu first, whatever its rows: one with every row off (a History of one page) has none to be on.
    if (e.key === "ArrowLeft" && submenu) { e.preventDefault(); close(); return; }
    const bs = buttons(); if (bs.length === 0) return;
    const cur = bs.indexOf(document.activeElement as HTMLButtonElement);
    const typing = Date.now() - typed.current.at < TYPE_SELECT_MS && typed.current.text !== "";
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key !== " " || typing)) {
      e.preventDefault();
      typeSelect(e.key, bs, cur);
    }
    else if (e.key === "ArrowDown") { e.preventDefault(); focusItem(cur + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusItem(cur - 1); }
    else if (e.key === "Home") { e.preventDefault(); focusItem(0); }
    else if (e.key === "End") { e.preventDefault(); focusItem(bs.length - 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bs[cur]?.click(); }
    else if (e.key === "ArrowRight" && bs[cur]?.dataset.submenu !== undefined) { e.preventDefault(); openSubmenu(Number(bs[cur]!.dataset.submenu), bs[cur]!, true); }
    // The pointer opened it, or it has no row to take the keyboard: the key is still on this menu's row.
    else if (e.key === "ArrowLeft" && sub && bs[cur]) { e.preventDefault(); closeSubmenu(bs[cur]!); }
  };

  /* Another app taking the window's focus puts the menu away, as an OS menu goes. A press in a browser
     pane's page does too, and comes from main (`onPagePressed`, use-anchored-popover.ts). */
  useEffect(() => {
    window.addEventListener("blur", close);
    return () => window.removeEventListener("blur", close);
  }, [close]);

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
    : isField(it)
    ? <MenuField key={i} field={it} onDone={close} />
    : !isRow(it)
    ? <div key={i} className="menu-sep" role="separator" />
    : (
      /* The pointer moves the one highlight the keyboard moves, as an OS menu's does: two lit rows —
         one under the pointer, one where the arrows left off — would be two answers to "which one". */
      <ListRow as="button" key={i} role={it.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
        disabled={it.disabled} title={it.title} aria-checked={it.checked !== undefined ? it.checked : undefined}
        aria-describedby={it.detail ? `${id}-d${i}` : undefined}
        className={(it.checked ? "checked" : "") + (it.danger ? " danger" : "")} data-no-agent={noAgentOf(it)}
        data-letter={it.letter?.toUpperCase()} aria-keyshortcuts={it.letter?.toUpperCase()}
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
        {it.letter && !it.kbd && <kbd className="menu-kbd" aria-hidden="true">{it.letter.toUpperCase()}</kbd>}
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
  const leaveFromSubmenu = () => { subReturn.current = returnFocusRef?.current ?? opener.current; setSub(null); close(); };
  const subItems = isSubmenu(opened) ? opened.items.map((it): MenuItem => isField(it)
    ? { ...it, onSubmit: (value: string) => { it.onSubmit(value); leaveFromSubmenu(); } }
    : !isRow(it) || it.keepOpen ? it : { ...it, keepOpen: true, onSelect: () => { it.onSelect(); leaveFromSubmenu(); } }) : [];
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
    {/* One per opening: opened while the last one is still fading, from its row or another, the same one
        reused would stay on its way out, and its timer would take the new submenu with it. */}
    {sub && isSubmenu(opened) && (
      <HtmlMenu key={sub.opening} items={subItems} anchorRef={subAnchor} returnFocusRef={subReturn} label={opened.label}
        onClose={() => setSub(null)} submenu={sub.beside} focusOnOpen={sub.byKey} />
    )}
    </>
  );
}

/** A menu's name field (`kind: "field"`): Return with words in it submits them and the menu goes. */
function MenuField({ field, onDone }: { field: FieldRow; onDone: () => void }) {
  const [value, setValue] = useState("");
  return (
    <input className="rename menu-field" aria-label={field.label} placeholder={field.placeholder} maxLength={field.maxLength}
      autoFocus value={value} onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const name = value.trim();
        if (!name) return;
        field.onSubmit(name);
        onDone();
      }} />
  );
}
