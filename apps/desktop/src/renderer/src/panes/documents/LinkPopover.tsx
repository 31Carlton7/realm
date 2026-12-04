import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useAnchoredPopover } from "../../components/use-anchored-popover";

/**
 * The formatting bar's Link: one address field under the button. Enter applies, Escape cancels, and a
 * link already under the caret arrives in the field so it can be edited or, emptied, removed.
 * `onApply` answers false when the editor refuses the address (an unsafe scheme), which the popover says.
 */
export function LinkPopover({ anchorRef, initial, onApply, onClose }: {
  anchorRef: RefObject<HTMLElement | null>;
  initial: string;
  onApply: (href: string) => boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  const [refused, setRefused] = useState(false);
  const { pos, closing, close } = useAnchoredPopover({ ref, anchorRef, onClose, returnFocusRef: anchorRef, exit: true });
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  return createPortal(
    <form ref={ref} className="cr-pop documents-link-pop" role="dialog" aria-label="Link"
      style={{ position: "fixed", left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? "visible" : "hidden", transformOrigin: pos?.origin ?? "top left" }}
      data-closing={closing || undefined}
      onSubmit={(e) => { e.preventDefault(); if (onApply(value.trim())) close(); else setRefused(true); }}>
      <input ref={field} type="text" inputMode="url" aria-label="Link address" placeholder="Paste or type an address"
        value={value} spellCheck={false} autoComplete="off"
        onChange={(e) => { setValue(e.target.value); setRefused(false); }} />
      {refused && <p className="cr-pop-note" data-tone="bad" role="alert">That address can’t be linked.</p>}
    </form>,
    document.body,
  );
}
