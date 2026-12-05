import { forwardRef, useRef, type HTMLAttributes, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useAnchoredPopover, type AnchoredPopover } from "./use-anchored-popover";

/** The length of `.popover.leave`'s fade (`--dur-menu-exit`): how long a dismissed popover stays in
 *  the DOM. styles.test.ts pins the two together. */
export const POPOVER_EXIT_MS = 70;

type PopoverOptions = Omit<Parameters<typeof useAnchoredPopover>[0], "ref" | "exitMs">;
export type PopoverState = AnchoredPopover & {
  ref: RefObject<HTMLDivElement | null>;
  /** The corner the surface grows from before it has been placed. */
  origin: string;
};

/**
 * Placement, dismissal and the exit for an anchored popover. Its state is the caller's, because a
 * picker sizes itself from `room` and holds its own focus model; `<Popover>` draws it.
 */
export function usePopover(options: PopoverOptions): PopoverState {
  const ref = useRef<HTMLDivElement>(null);
  const state = useAnchoredPopover({ ...options, ref, exitMs: POPOVER_EXIT_MS });
  const origin = `${options.placement === "up" ? "bottom" : "top"} ${options.align ?? "left"}`;
  return { ...state, ref, origin };
}

type SurfaceProps = HTMLAttributes<HTMLDivElement> & {
  /** Grows out of its anchor (`.popover.enter`). Off for a menu, which opens whole as NSMenu does,
   *  and for a list that opens and closes between keystrokes. */
  enter?: boolean;
  /** On its way out: a 70 ms fade, inert and pointer-dead for its length. */
  leaving?: boolean;
};

/** The popover's surface where something else places it: in flow, or by its own stylesheet. */
export const PopoverSurface = forwardRef<HTMLDivElement, SurfaceProps>(function PopoverSurface(
  { enter = true, leaving = false, className, ...rest },
  ref,
) {
  const motion = leaving ? "leave" : enter ? "enter" : null;
  return <div ref={ref} {...rest} className={["popover", motion, className].filter(Boolean).join(" ")} inert={leaving || undefined} />;
});

/** An anchored popover, portalled so no ancestor's overflow can clip it, at the place `usePopover`
 *  found for it. Hidden until it has been measured, so a flip is never seen as a jump. */
export function Popover({ state, style, ...rest }: Omit<SurfaceProps, "leaving"> & { state: PopoverState }) {
  const { ref, pos, closing, origin } = state;
  return createPortal(
    <PopoverSurface ref={ref} leaving={closing} {...rest}
      style={{ position: "fixed", left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? "visible" : "hidden",
        transformOrigin: pos?.origin ?? origin, ...style }} />,
    document.body,
  );
}
