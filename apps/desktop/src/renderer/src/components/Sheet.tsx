import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import { useDissolve } from "./ScrollFades";
import { createPortal } from "react-dom";
import { centerOverComplement } from "../state/no-overlay";
import { useBrowserRects } from "../state/store";

const FOCUSABLE = 'input, select, textarea, button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** Generic modal: dimmed backdrop + centered panel. Escape or backdrop click closes; Tab wraps
 *  inside the panel; the first focusable control receives focus on open.
 *
 *  W2 (no-overlay): while a browser pane is open, the panel centers over the widest non-browser
 *  column instead of the window — the native view paints over anything window-centered. The store
 *  side (openSheet) has already snapped an over-wide browser leaf to a ≤50% split by the time this
 *  renders, so the column is normally sheet-sized; the width cap is the backstop.
 *
 *  PORTALLED TO `document.body`, like every other floating surface here (Menu, PageOverlay, the
 *  composer's pickers). Not a stylistic tidy-up: `.panel` and `.page` both carry
 *  `container-type: inline-size`, and container-type applies LAYOUT CONTAINMENT, which makes the
 *  element a containing block for `position: fixed` descendants. Rendered in place, the backdrop's
 *  `position: fixed; inset: 0` therefore resolved against the pane that opened the sheet rather
 *  than the window: the scrim dimmed one pane instead of the app, `.panel`'s `overflow: hidden`
 *  CLIPPED the panel (a sheet raised from the Connections page lost its left edge), and the
 *  viewport coordinates `centerOverComplement` returns below were measured against the wrong
 *  origin. The z-index ladder in the stylesheet already says a sheet floats over a page; only the
 *  DOM position made that a lie. */
export function Sheet({ title, onClose, children, footer, width = 420, tone, titleAside, bare, panelClass, layout, playing }: {
  title: string; onClose: () => void; children: ReactNode;
  /** `confirm` sets the sheet's title on the title-s step: the confirmation pattern (ConfirmSheet). */
  tone?: "confirm";
  /** Sits right after the title, e.g. an info glyph. */
  titleAside?: ReactNode;
  /** Actions that stay put while the body scrolls — the sheet's decision, at the end of what it is
   *  a decision about. Absent means no bar at all rather than an empty one. */
  footer?: ReactNode;
  width?: number;
  /** The Connections mockup's sheet: one padded panel with its title and close inside it, no body of its own. */
  bare?: boolean;
  /** A sheet that draws everything inside its panel itself (What's new): no head, body or foot, and
   *  the caller's class on the panel instead of `.sheet`, and `<class>-backdrop` on its scrim. */
  panelClass?: string;
  /** Such a sheet's current layout and whether its film is running, as the data attributes its stylesheet keys on. */
  layout?: string;
  playing?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  /* The body scrolls between the head and the foot, and dissolves at an end once there is more of it
     there. The panel itself cannot take the mask: it would take the panel's shadow with it. */
  const body = useRef<HTMLDivElement>(null);
  useDissolve(body);
  const browserRects = useBrowserRects();
  const spot = centerOverComplement({ width: window.innerWidth, height: window.innerHeight }, browserRects, width);
  /* A headed sheet scrolls in its body. These two have to scroll as a whole in a short window: a panel
     a caller draws itself, and the bare one, which hangs 104px down and keeps 24px under it. */
  const scroll: CSSProperties = panelClass ? { overflowY: "auto" } : bare ? { overflowY: "auto", maxHeight: "calc(100vh - 128px)" } : {};
  const style: CSSProperties = spot
    ? { ...scroll, width: spot.width, position: "absolute", left: spot.left, top: "50%", transform: "translateY(-50%)" }
    /* The inline width beats a caller's stylesheet cap, so the window's own cap goes inline too. */
    : { ...scroll, width, maxWidth: "calc(100vw - 48px)" };
  useEffect(() => {
    const el = panel.current; if (!el) return;
    const prev = document.activeElement as HTMLElement | null;
    (panelClass ? el : (el.querySelector(".sheet-body, .cx-panel-body") ?? el).querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        /* A popup that a control in the panel has open — the icon picker, portalled out of it —
           answers its own Escape. Both listen on window and this one was registered first, so
           without this the key that closes the picker closed the sheet under it too: mount order,
           not stacking order (design.md). Asked of the control, which says so whether the focus is
           in the popup, on the control, or nowhere at all. */
        if (el.querySelector('[aria-haspopup]:not([aria-haspopup="false"])[aria-expanded="true"]')) return;
        e.stopPropagation(); onClose(); return;
      }
      if (e.key !== "Tab") return;
      const nodes = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)); if (nodes.length === 0) return;
      const first = nodes[0]!, last = nodes[nodes.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      /* Focus goes back where it came from — unless something outside the sheet has the keyboard by
         now (the session New space just opened), which a restore would take it back from. The panel
         is already out of the DOM here, so focus it held reads as the body. */
      const now = document.activeElement;
      if (!now || now === document.body || el.contains(now)) prev?.focus?.();
    };
  }, [onClose, panelClass]);
  return createPortal(
    <div className={"sheet-backdrop" + (panelClass ? ` ${panelClass}-backdrop` : "")} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title} className={panelClass ?? (bare ? "sheet cx-panel" : "sheet")} data-tone={tone} data-layout={layout} data-playing={playing ? "" : undefined} style={style} tabIndex={-1}>
        {panelClass ? children : bare ? (
          <>
            <div className="sh"><h2>{title}</h2><button type="button" className="cx-btn icon sm ghost" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon name="close" size={16} /></button></div>
            <div className="cx-panel-body" ref={body}>{children}</div>
          </>
        ) : (
          <>
            <div className="sheet-head">{titleAside ? <span className="sheet-title"><h3>{title}</h3>{titleAside}</span> : <h3>{title}</h3>}<button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}><Icon name="close" size={14} /></button></div>
            <div className="sheet-body" ref={body}>{children}</div>
            {footer && <div className="sheet-foot">{footer}</div>}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
