import { createElement, type ComponentPropsWithRef, type ReactNode } from "react";

type RowProps = {
  /** The row the keyboard or the pointer is on. */
  active?: boolean;
  /** A key drawn at the row's end, in the menus' key chip. */
  keycap?: ReactNode;
  /** A row that carries a second line grows past the 32 a one-line row holds. */
  multiline?: boolean;
};

/**
 * One row of a picker or a menu: 32 tall, on the menu-row corner, the label and its marks on one line.
 * A `div` where the list's own keyboard moves the highlight (`role="option"`), a `button` where the
 * row takes focus itself.
 */
export function ListRow(props: RowProps & (({ as?: "div" } & ComponentPropsWithRef<"div">) | ({ as: "button" } & ComponentPropsWithRef<"button">))) {
  const { as = "div", active, keycap, multiline, className, children, ...rest } = props;
  return createElement(as, {
    ...rest,
    className: className ? `list-row ${className}` : "list-row",
    "data-active": active || undefined,
    "data-lines": multiline ? "many" : undefined,
  }, children, keycap != null && keycap !== false ? <kbd className="menu-kbd">{keycap}</kbd> : null);
}
