import { forwardRef, type InputHTMLAttributes } from "react";

/* The one typed-search control. `.search-field` is the input itself, so a caller that wants a
   magnifier or a clear button lays it out beside this, as the Library and the code review tree do.
   The height is the rung's token: compact 32 for sidebars and toolbars, tall 44 for forms and sheets. */
export type SearchFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "type"> & {
  size?: "compact" | "tall";
};

export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { size = "compact", className, ...rest },
  ref,
) {
  return (
    <input ref={ref} type="search" className={className ? `search-field ${className}` : "search-field"}
      data-size={size} {...rest} />
  );
});
