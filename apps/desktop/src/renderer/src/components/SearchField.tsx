import { Icon } from "@realm/ui";
import { forwardRef, type InputHTMLAttributes } from "react";

/* The one typed-search control: the magnifier, the field and, where a chord opens it, its key.
   The label is the field's box, so a press anywhere on it (the glyph, the padding) lands in the
   input. Compact (32) sits in sidebars, toolbars and list heads; tall (44) is for forms, sheets and
   popover heads, where the field is the task. */
export type SearchFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "type"> & {
  size?: "compact" | "tall";
  /** The chord that focuses this field, drawn as a key at its end ("⌘F"). */
  shortcut?: string;
};

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { size = "compact", shortcut, className, ...rest },
  ref,
) {
  return (
    <label className={className ? `search-field ${className}` : "search-field"} data-size={size}>
      <Icon name="search" size={16} className="search-field-glyph" />
      <input ref={ref} type="search" className="search-field-input" {...rest} />
      {shortcut && <kbd className="menu-kbd search-field-key">{shortcut}</kbd>}
    </label>
  );
});
