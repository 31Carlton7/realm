import type { InputHTMLAttributes } from "react";

/** Realm's radio (`.radio` in controls.css): a native radio input wearing the app's 18px ring and dot. */
export function Radio({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return <input {...props} type="radio" className={className ? `radio ${className}` : "radio"} />;
}

/** The same ring and dot for a choice whose input is the whole card around it, hidden from sight. */
export function RadioMark({ on }: { on: boolean }) {
  return <span className="radio" data-on={on || undefined} aria-hidden="true" />;
}
