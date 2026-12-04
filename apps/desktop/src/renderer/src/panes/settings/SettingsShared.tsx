import { useEffect, useReducer, type CSSProperties } from "react";
import { useApp } from "../../state/store";

/**
 * A range input whose FILL is drawn by us.
 *
 * `accent-color` fills a native track but leaves its geometry alone, and `appearance: none` gives
 * back the geometry but takes the fill with it. Neither alone produces a track that matches the rest
 * of the app, so the filled portion rides a CSS variable computed here — from the same three numbers
 * the input itself is given, so the paint and the value cannot disagree.
 */
export function Slider({ value, min, max, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { value: number; min: number; max: number }) {
  const pct = max === min ? 0 : ((value - min) / (max - min)) * 100;
  return <input type="range" {...rest} min={min} max={max} value={value}
    style={{ "--fill": `${pct}%` } as React.CSSProperties} />;
}

/**
 * The real macOS icon for each capability's app, fetched once and cached for the window's life.
 *
 * A permissions page that names Calendar, Reminders and Mail in words asks the reader to translate;
 * their own icons are the thing they already recognise. Realm draws no stand-in — a capability with
 * no app (Full Disk Access) and one whose app is not installed (the iWork bundles are optional) both
 * answer null, and those rows show nothing rather than a generic placeholder that would claim there
 * is an app to think about.
 */
const APP_ICONS = new Map<string, string | null>();

function useAppIcon(id: string): string | null {
  const macAppIcon = useApp((s) => s.macAppIcon);
  /* Read THROUGH the cache on every render, and re-render when it fills. The obvious shape — hold
     the url in state, set it when the promise lands — loses the answer whenever the effect's
     cleanup runs before that: the cache fills, `live` is already false, and nothing ever reads the
     cache again because `useState`'s initialiser only runs at mount. That is not hypothetical; it
     is what shipped and why the icons were missing in a real window while the IPC answered fine. */
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (APP_ICONS.has(id)) return;
    // Marked pending BEFORE the await, so a second row for the same app does not ask twice.
    APP_ICONS.set(id, null);
    void macAppIcon(id)
      .then((url) => { APP_ICONS.set(id, url); if (url) redraw(); })
      .catch(() => { /* stays null; the row simply shows nothing */ });
  }, [id, macAppIcon]);
  return APP_ICONS.get(id) ?? null;
}

/** The icon slot. Absent rather than empty when there is no app: a blank box in a column of icons
 *  reads as an image that failed to load. */
export function AppIcon({ id }: { id: string }) {
  const icon = useAppIcon(id);
  return icon ? <img className="tcc-app-icon" src={icon} alt="" aria-hidden="true" /> : null;
}

export const TCC_STATE_LABEL = { granted: "Granted", denied: "Not granted", unknown: "Can't be checked until used" } as const;

/** The grants Computer control asks for and repairs itself. */
export const COMPUTER_GRANT_IDS: ReadonlySet<string> = new Set(["accessibility", "screenRecording"]);
